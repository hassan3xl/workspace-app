import hashlib
import hmac
import json
import time
from urllib.parse import parse_qsl

import requests
from allauth.socialaccount.models import SocialAccount
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core import signing
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from apps.notifications.models import Notification
from apps.users.models import Profile, TelegramOTPRequest
from apps.users.signals import format_person_name, sync_google_profile_data
from apps.workspace.models import (
    ActivityLog,
    Comment,
    Project,
    ProjectMember,
    Task,
    Workspace,
    WorkspaceDocument,
    WorkspaceInvitation,
    WorkspaceMember,
)

User = get_user_model()

TELEGRAM_PENDING_SALT = "telegram-pending-auth"


class TelegramAuthError(Exception):
    """Raised when Telegram authentication payload verification fails."""


class TelegramDeliveryError(Exception):
    """Raised when sending an OTP message via Telegram Bot API fails."""


def get_telegram_bot_token() -> str:
    return (getattr(settings, "TELEGRAM_BOT_TOKEN", None) or "").strip()


def get_telegram_bot_id() -> str:
    token = get_telegram_bot_token()
    if ":" in token:
        bot_id = token.split(":", 1)[0].strip()
        if bot_id.isdigit():
            return bot_id
    return ""


def get_telegram_bot_username() -> str:
    configured = (getattr(settings, "TELEGRAM_BOT_USERNAME", None) or "").strip().lstrip("@")
    if configured:
        return configured

    cached = cache.get("telegram_bot_username")
    if cached:
        return cached

    token = get_telegram_bot_token()
    if not token:
        return ""

    try:
        resp = requests.get(f"https://api.telegram.org/bot{token}/getMe", timeout=3)
        if resp.ok:
            data = resp.json()
            username = (data.get("result") or {}).get("username", "").strip().lstrip("@")
            if username:
                cache.set("telegram_bot_username", username, timeout=3600)
                return username
    except Exception:
        pass
    return ""


def verify_telegram_auth_data(
    payload: dict,
    bot_token: str | None = None,
    max_age_seconds: int = 86400,
) -> dict:
    """
    Verify Telegram Login Widget data per official Telegram specification:
    https://core.telegram.org/widgets/login#checking-authorization
    """
    token = (bot_token or get_telegram_bot_token()).strip()
    if not token:
        raise TelegramAuthError("Telegram bot token is not configured on the server.")

    if not isinstance(payload, dict):
        raise TelegramAuthError("Invalid Telegram payload format.")

    received_hash = str(payload.get("hash") or "").strip()
    if not received_hash:
        raise TelegramAuthError("Missing Telegram auth hash.")

    raw_id = payload.get("id")
    try:
        tg_id = int(raw_id)
        if tg_id <= 0:
            raise ValueError
    except (TypeError, ValueError):
        raise TelegramAuthError("Invalid Telegram user ID.")

    raw_auth_date = payload.get("auth_date")
    try:
        auth_date = int(raw_auth_date)
    except (TypeError, ValueError):
        raise TelegramAuthError("Invalid Telegram auth_date.")

    now = int(time.time())
    if auth_date > now + 300:
        raise TelegramAuthError("Telegram auth_date is in the future.")
    if max_age_seconds and (now - auth_date) > max_age_seconds:
        raise TelegramAuthError("Telegram authentication data has expired. Please try again.")

    check_items = []
    allowed_widget_fields = ("auth_date", "first_name", "id", "last_name", "photo_url", "username")
    for key in sorted(allowed_widget_fields):
        if key not in payload:
            continue
        val = payload.get(key)
        if val is None or val == "":
            continue
        check_items.append(f"{key}={val}")

    data_check_string = "\n".join(check_items)
    secret_key = hashlib.sha256(token.encode("utf-8")).digest()
    expected_hash = hmac.new(
        secret_key, data_check_string.encode("utf-8"), hashlib.sha256
    ).hexdigest()

    if not hmac.compare_digest(expected_hash, received_hash):
        raise TelegramAuthError("Invalid Telegram authentication signature.")

    return {
        "telegram_id": tg_id,
        "first_name": str(payload.get("first_name") or "").strip(),
        "last_name": str(payload.get("last_name") or "").strip(),
        "username": str(payload.get("username") or "").strip().lstrip("@"),
        "photo_url": str(payload.get("photo_url") or "").strip(),
        "auth_date": auth_date,
    }


def verify_telegram_webapp_init_data(
    init_data: str,
    bot_token: str | None = None,
    max_age_seconds: int = 86400,
) -> dict:
    """Verify Telegram Mini App window.Telegram.WebApp.initData string."""
    token = (bot_token or get_telegram_bot_token()).strip()
    if not token:
        raise TelegramAuthError("Telegram bot token is not configured on the server.")

    parsed = dict(parse_qsl(init_data, keep_blank_values=True))
    received_hash = parsed.pop("hash", "").strip()
    if not received_hash:
        raise TelegramAuthError("Missing Telegram WebApp hash.")

    try:
        auth_date = int(parsed.get("auth_date", ""))
    except (TypeError, ValueError):
        raise TelegramAuthError("Invalid Telegram WebApp auth_date.")

    now = int(time.time())
    if auth_date > now + 300 or (max_age_seconds and (now - auth_date) > max_age_seconds):
        raise TelegramAuthError("Telegram WebApp session has expired.")

    data_check_string = "\n".join(f"{k}={parsed[k]}" for k in sorted(parsed.keys()))
    secret_key = hmac.new(b"WebAppData", token.encode("utf-8"), hashlib.sha256).digest()
    expected_hash = hmac.new(
        secret_key, data_check_string.encode("utf-8"), hashlib.sha256
    ).hexdigest()

    if not hmac.compare_digest(expected_hash, received_hash):
        raise TelegramAuthError("Invalid Telegram WebApp signature.")

    try:
        user_data = json.loads(parsed.get("user", "{}"))
    except json.JSONDecodeError:
        raise TelegramAuthError("Invalid Telegram WebApp user payload.")

    tg_id = int(user_data.get("id", 0))
    if tg_id <= 0:
        raise TelegramAuthError("Invalid Telegram WebApp user ID.")

    return {
        "telegram_id": tg_id,
        "first_name": str(user_data.get("first_name") or "").strip(),
        "last_name": str(user_data.get("last_name") or "").strip(),
        "username": str(user_data.get("username") or "").strip().lstrip("@"),
        "photo_url": str(user_data.get("photo_url") or "").strip(),
        "auth_date": auth_date,
    }


def create_telegram_pending_token(tg_data: dict) -> str:
    return signing.dumps(tg_data, salt=TELEGRAM_PENDING_SALT)


def verify_telegram_pending_token(token: str, max_age: int = 600) -> dict:
    try:
        data = signing.loads(token, salt=TELEGRAM_PENDING_SALT, max_age=max_age)
        if not isinstance(data, dict) or not data.get("telegram_id"):
            raise TelegramAuthError("Invalid Telegram pending token.")
        return data
    except signing.SignatureExpired:
        raise TelegramAuthError("Telegram verification session expired. Please authenticate with Telegram again.")
    except signing.BadSignature:
        raise TelegramAuthError("Invalid Telegram verification session token.")


def sync_telegram_profile_data(user, tg_data: dict):
    if not user or not user.pk or not tg_data:
        return

    tg_username = str(tg_data.get("username") or "").strip().lstrip("@")
    if tg_username and user.telegram_username != tg_username:
        user.telegram_username = tg_username
        user.save(update_fields=["telegram_username", "updated_at"])

    profile, _ = Profile.objects.get_or_create(user=user)
    updated = False

    first_name = format_person_name(tg_data.get("first_name", ""))
    last_name = format_person_name(tg_data.get("last_name", ""))

    if first_name and not profile.first_name:
        profile.first_name = first_name
        updated = True
    if last_name and not profile.last_name:
        profile.last_name = last_name
        updated = True

    if not profile.username or profile.username.startswith("user-"):
        base = (
            tg_username.lower()
            or f"{first_name}{last_name}".lower().replace(" ", "")
            or f"tg{user.telegram_id}"
        )
        candidate = "".join(ch for ch in base if ch.isalnum() or ch in ("_", "-"))[:80] or f"tg{user.telegram_id}"
        counter = 1
        final_candidate = candidate
        while Profile.objects.filter(username=final_candidate).exclude(id=profile.id).exists():
            final_candidate = f"{candidate[:75]}{counter}"
            counter += 1
        profile.username = final_candidate
        updated = True

    if updated:
        profile.save()
        cache.delete(f"user_profile:{user.id}")
    cache.delete(f"user_account:{user.id}")


def send_telegram_otp(telegram_id: int) -> str:
    token = get_telegram_bot_token()
    if not token:
        raise TelegramDeliveryError("Telegram bot token is not configured on the server.")

    otp = TelegramOTPRequest.generate_code()
    TelegramOTPRequest.objects.update_or_create(
        telegram_id=telegram_id,
        defaults={
            "otp_code": otp,
            "is_verified": False,
            "attempts": 0,
            "created_at": timezone.now(),
        },
    )

    text = (
        f"Your verification code is: {otp}\n\n"
        "Enter this code in the app to authenticate or link your Telegram account. "
        "It expires in 10 minutes."
    )
    try:
        resp = requests.post(
            f"https://api.telegram.org/bot{token}/sendMessage",
            json={"chat_id": telegram_id, "text": text},
            timeout=8,
        )
    except requests.RequestException as exc:
        raise TelegramDeliveryError(f"Could not reach Telegram API: {exc}")

    if not resp.ok:
        bot_username = get_telegram_bot_username()
        hint = (
            f" Please open https://t.me/{bot_username} and press Start first, then try again."
            if bot_username
            else " Make sure you have started a chat with the bot first and entered the right numeric Telegram ID."
        )
        try:
            err_desc = resp.json().get("description", resp.text)
        except Exception:
            err_desc = resp.text
        raise TelegramDeliveryError(f"Telegram could not deliver the message ({err_desc}).{hint}")

    return otp


def verify_google_access_token(access_token: str) -> dict:
    if not access_token:
        raise ValueError("Google access_token is required.")

    resp = requests.get(
        "https://www.googleapis.com/oauth2/v3/userinfo",
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=10,
    )
    if not resp.ok:
        raise ValueError("Failed to verify Google access token.")

    data = resp.json()
    email = (data.get("email") or "").lower().strip()
    if not email:
        raise ValueError("Google account did not return an email address.")
    if data.get("email_verified") is False:
        raise ValueError("Google account email is not verified.")

    uid = str(data.get("sub") or data.get("id") or "").strip()
    if not uid:
        raise ValueError("Google account did not return a user identifier.")

    return {
        "email": email,
        "uid": uid,
        "extra_data": data,
    }


def attach_google_to_user(user, google_info: dict):
    """Attach a verified Google SocialAccount (and email if missing) to user."""
    email = google_info["email"]
    uid = google_info["uid"]
    extra_data = google_info["extra_data"]

    if not user.email:
        user.email = email
        user.save(update_fields=["email", "updated_at"])

    SocialAccount.objects.get_or_create(
        provider="google",
        uid=uid,
        defaults={"user": user, "extra_data": extra_data},
    )
    sync_google_profile_data(user, extra_data)
    cache.delete(f"user_profile:{user.id}")
    cache.delete(f"user_account:{user.id}")


@transaction.atomic
def merge_users(source_user, target_user):
    """
    Merge `source_user` into `target_user` without losing workspace memberships,
    projects, tasks, notifications, or auth providers, then delete `source_user`.
    """
    if not source_user or not target_user or source_user.pk == target_user.pk:
        return target_user

    source_tg_id = source_user.telegram_id
    source_tg_username = source_user.telegram_username
    source_email = source_user.email
    source_password = source_user.password if source_user.has_usable_password() else None

    # Clear unique identifiers on source_user first before assigning to target_user
    fields_to_clear = []
    if source_tg_id is not None and target_user.telegram_id is None:
        source_user.telegram_id = None
        source_user.telegram_username = None
        fields_to_clear.extend(["telegram_id", "telegram_username"])
    if source_email and not target_user.email:
        source_user.email = None
        fields_to_clear.append("email")
    if fields_to_clear:
        source_user.save(update_fields=fields_to_clear)

    target_update_fields = []
    if source_tg_id is not None and target_user.telegram_id is None:
        target_user.telegram_id = source_tg_id
        target_user.telegram_username = source_tg_username
        target_update_fields.extend(["telegram_id", "telegram_username"])
    if source_email and not target_user.email:
        target_user.email = source_email
        target_update_fields.append("email")
    if source_password and not target_user.has_usable_password():
        target_user.password = source_password
        target_update_fields.append("password")
    if target_update_fields:
        target_user.save(update_fields=target_update_fields)

    # Transfer SocialAccounts
    for sa in SocialAccount.objects.filter(user=source_user):
        if not SocialAccount.objects.filter(provider=sa.provider, uid=sa.uid).exclude(pk=sa.pk).exists():
            sa.user = target_user
            sa.save(update_fields=["user"])

    # Merge Profile missing fields
    source_profile = Profile.objects.filter(user=source_user).first()
    target_profile, _ = Profile.objects.get_or_create(user=target_user)
    if source_profile:
        prof_updated = False
        for attr in ("first_name", "last_name", "bio", "phone_number"):
            if not getattr(target_profile, attr) and getattr(source_profile, attr):
                setattr(target_profile, attr, getattr(source_profile, attr))
                prof_updated = True
        if not target_profile.avatar and source_profile.avatar:
            target_profile.avatar = source_profile.avatar
            prof_updated = True
        if prof_updated:
            target_profile.save()

    # Transfer Workspace ownership & memberships
    Workspace.objects.filter(owner=source_user).update(owner=target_user)

    role_rank = {"owner": 3, "admin": 2, "member": 1}
    for membership in WorkspaceMember.objects.filter(user=source_user):
        existing = WorkspaceMember.objects.filter(
            workspace=membership.workspace, user=target_user
        ).first()
        if existing:
            if role_rank.get(membership.role, 0) > role_rank.get(existing.role, 0):
                existing.role = membership.role
                existing.save(update_fields=["role"])
            membership.delete()
        else:
            membership.user = target_user
            membership.save(update_fields=["user"])

    WorkspaceInvitation.objects.filter(invited_by=source_user).update(invited_by=target_user)
    for invite in WorkspaceInvitation.objects.filter(invited_user=source_user):
        if WorkspaceInvitation.objects.filter(
            workspace=invite.workspace, invited_user=target_user
        ).exists():
            invite.delete()
        else:
            invite.invited_user = target_user
            invite.save(update_fields=["invited_user"])

    Project.objects.filter(created_by=source_user).update(created_by=target_user)
    perm_rank = {"edit": 2, "view": 1}
    for pm in ProjectMember.objects.filter(user=source_user):
        existing_pm = ProjectMember.objects.filter(project=pm.project, user=target_user).first()
        if existing_pm:
            if perm_rank.get(pm.permission, 0) > perm_rank.get(existing_pm.permission, 0):
                existing_pm.permission = pm.permission
                existing_pm.save(update_fields=["permission"])
            pm.delete()
        else:
            pm.user = target_user
            pm.save(update_fields=["user"])

    Task.objects.filter(assigned_to=source_user).update(assigned_to=target_user)
    Task.objects.filter(created_by=source_user).update(created_by=target_user)
    Task.objects.filter(started_by=source_user).update(started_by=target_user)
    Comment.objects.filter(author=source_user).update(author=target_user)
    WorkspaceDocument.objects.filter(uploaded_by=source_user).update(uploaded_by=target_user)
    ActivityLog.objects.filter(actor=source_user).update(actor=target_user)
    Notification.objects.filter(recipient=source_user).update(recipient=target_user)
    Notification.objects.filter(actor=source_user).update(actor=target_user)

    source_id = source_user.id
    source_user.delete()

    cache.delete(f"user_profile:{source_id}")
    cache.delete(f"user_account:{source_id}")
    cache.delete(f"user_profile:{target_user.id}")
    cache.delete(f"user_account:{target_user.id}")
    return target_user
