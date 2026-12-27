# pyright: reportUnreachable=false

from allauth.socialaccount.models import SocialAccount
from allauth.socialaccount.providers.google.views import GoogleOAuth2Adapter
from allauth.socialaccount.providers.oauth2.client import OAuth2Client
from dj_rest_auth.registration.views import SocialLoginView
from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.models import update_last_login
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from api.serializers.user_serializers import SelfUserSerializer
from apps.users.models import OTPRequest, TelegramOTPRequest
from apps.users.signals import sync_google_profile_data
from apps.users.utils.send_otp import send_otp_email
from apps.users.utils.telegram_auth import (
    TelegramAuthError,
    TelegramDeliveryError,
    attach_google_to_user,
    create_telegram_pending_token,
    get_telegram_bot_id,
    get_telegram_bot_token,
    get_telegram_bot_username,
    merge_users,
    send_telegram_otp,
    sync_telegram_profile_data,
    verify_google_access_token,
    verify_telegram_auth_data,
    verify_telegram_pending_token,
    verify_telegram_webapp_init_data,
)

User = get_user_model()


def _jwt_response_for_user(user, extra: dict | None = None, http_status: int = status.HTTP_200_OK):
    refresh = RefreshToken.for_user(user)
    update_last_login(None, user)
    payload = {
        "access": str(refresh.access_token),
        "refresh": str(refresh),
        "user": SelfUserSerializer(user).data,
    }
    if extra:
        payload.update(extra)
    return Response(payload, status=http_status)


def _connections_payload(user) -> dict:
    google_sa = SocialAccount.objects.filter(user=user, provider="google").first()
    google_email = None
    if google_sa and isinstance(google_sa.extra_data, dict):
        google_email = google_sa.extra_data.get("email")

    return {
        "email": user.email,
        "has_password": user.has_usable_password(),
        "google_connected": bool(google_sa),
        "google_email": google_email,
        "telegram_connected": user.telegram_id is not None,
        "telegram_id": user.telegram_id,
        "telegram_username": user.telegram_username,
    }


def _extract_verified_telegram_data(data: dict) -> dict:
    init_data = data.get("init_data")
    if init_data and isinstance(init_data, str):
        return verify_telegram_webapp_init_data(init_data)
    return verify_telegram_auth_data(data)


def _conflict_merge_response(existing_user, error_message: str, code: str):
    profile = getattr(existing_user, "profile", None)
    return Response(
        {
            "error": error_message,
            "code": code,
            "can_merge": True,
            "existing_account": {
                "id": str(existing_user.id),
                "email": existing_user.email,
                "username": getattr(profile, "username", None),
                "telegram_id": existing_user.telegram_id,
                "telegram_username": existing_user.telegram_username,
                "has_email": bool(existing_user.email),
            },
        },
        status=status.HTTP_409_CONFLICT,
    )


def _link_telegram_to_authenticated_user(
    current_user, tg_data: dict, confirm_merge: bool = False, auto_linked: bool = False
):
    tg_id = tg_data["telegram_id"]
    other_user = User.objects.filter(telegram_id=tg_id).exclude(pk=current_user.pk).first()

    if other_user:
        if not confirm_merge:
            return _conflict_merge_response(
                other_user,
                "This Telegram account is already linked to another account. You can merge them to avoid duplicate accounts.",
                "TELEGRAM_ALREADY_LINKED",
            )
        # Merge duplicate Telegram account into current_user (keep current_user if it has email, else merge into whichever has email)
        if other_user.email and not current_user.email:
            target = merge_users(current_user, other_user)
            sync_telegram_profile_data(target, tg_data)
            return _jwt_response_for_user(
                target,
                {
                    "linked": True,
                    "merged": True,
                    "auto_linked": auto_linked,
                    "connections": _connections_payload(target),
                },
            )
        target = merge_users(other_user, current_user)
        sync_telegram_profile_data(target, tg_data)
        return _jwt_response_for_user(
            target,
            {
                "linked": True,
                "merged": True,
                "auto_linked": auto_linked,
                "connections": _connections_payload(target),
            },
        )

    if current_user.telegram_id is not None and current_user.telegram_id != tg_id:
        return Response(
            {
                "error": "Your account is already linked to a different Telegram ID. Unlink it first before linking a new one."
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    current_user.telegram_id = tg_id
    current_user.telegram_username = tg_data.get("username") or current_user.telegram_username
    current_user.save(update_fields=["telegram_id", "telegram_username", "updated_at"])
    sync_telegram_profile_data(current_user, tg_data)
    cache.delete(f"user_profile:{current_user.id}")
    cache.delete(f"user_account:{current_user.id}")

    return Response(
        {
            "message": "Telegram account linked successfully.",
            "linked": True,
            "auto_linked": auto_linked,
            "user": SelfUserSerializer(current_user).data,
            "connections": _connections_payload(current_user),
        },
        status=status.HTTP_200_OK,
    )


class GoogleLogin(SocialLoginView):
    adapter_class = GoogleOAuth2Adapter
    # callback_url must match EXACTLY what you put in Google Cloud Console
    callback_url = getattr(settings, "GOOGLE_CALLBACK_URL", "https://workspace.mercanest.tech")
    client_class = OAuth2Client

    def post(self, request, *args, **kwargs):
        response = super().post(request, *args, **kwargs)
        if response.status_code in (200, 201):
            try:
                user = getattr(self, "user", None) or (
                    request.user if request.user and request.user.is_authenticated else None
                )
                if user and getattr(user, "pk", None) and User.objects.filter(pk=user.pk).exists():
                    sa = SocialAccount.objects.filter(user=user, provider="google").first()
                    if sa:
                        sync_google_profile_data(user, sa.extra_data)
            except Exception:
                pass
        return response


class TelegramConfigView(APIView):
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        token = get_telegram_bot_token()
        return Response(
            {
                "enabled": bool(token),
                "bot_id": get_telegram_bot_id(),
                "bot_username": get_telegram_bot_username(),
            }
        )


class TelegramLoginView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        try:
            tg_data = _extract_verified_telegram_data(request.data)
        except TelegramAuthError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        tg_id = tg_data["telegram_id"]
        existing_user = User.objects.filter(telegram_id=tg_id).first()

        # If caller is already signed in, auto-link (or report merge conflict)
        if request.user and request.user.is_authenticated:
            confirm_merge = bool(request.data.get("confirm_merge"))
            return _link_telegram_to_authenticated_user(
                request.user, tg_data, confirm_merge=confirm_merge, auto_linked=True
            )

        if existing_user:
            if not existing_user.is_active:
                return Response(
                    {"error": "This account is inactive."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            sync_telegram_profile_data(existing_user, tg_data)
            return _jwt_response_for_user(existing_user, {"created": False, "linked": True})

        if bool(request.data.get("create_if_missing")):
            new_user = User.objects.create_user(
                telegram_id=tg_id,
                telegram_username=tg_data.get("username") or None,
            )
            sync_telegram_profile_data(new_user, tg_data)
            return _jwt_response_for_user(
                new_user, {"created": True}, http_status=status.HTTP_201_CREATED
            )

        telegram_token = create_telegram_pending_token(tg_data)
        return Response(
            {
                "status": "linking_required",
                "requires_linking_choice": True,
                "telegram_token": telegram_token,
                "telegram_profile": {
                    "telegram_id": tg_data["telegram_id"],
                    "first_name": tg_data["first_name"],
                    "last_name": tg_data["last_name"],
                    "username": tg_data["username"],
                    "photo_url": tg_data["photo_url"],
                },
            },
            status=status.HTTP_200_OK,
        )


class TelegramCompleteAuthView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        telegram_token = request.data.get("telegram_token")
        action = (request.data.get("action") or "").strip()

        if not telegram_token:
            return Response(
                {"error": "telegram_token is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            tg_data = verify_telegram_pending_token(telegram_token)
        except TelegramAuthError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        tg_id = tg_data["telegram_id"]
        tg_username = tg_data.get("username") or None

        if action == "create":
            existing = User.objects.filter(telegram_id=tg_id).first()
            if existing:
                if not existing.is_active:
                    return Response(
                        {"error": "This account is inactive."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                sync_telegram_profile_data(existing, tg_data)
                return _jwt_response_for_user(existing, {"created": False, "linked": True})

            user = User.objects.create_user(
                telegram_id=tg_id,
                telegram_username=tg_username,
            )
            sync_telegram_profile_data(user, tg_data)
            return _jwt_response_for_user(
                user, {"created": True}, http_status=status.HTTP_201_CREATED
            )

        if action == "link_password":
            email = (request.data.get("email") or "").lower().strip()
            password = request.data.get("password") or ""
            if not email or not password:
                return Response(
                    {"error": "Email and password are required."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            existing = User.objects.filter(email__iexact=email).first()
            if not existing or not existing.check_password(password):
                return Response(
                    {"error": "Invalid email or password."},
                    status=status.HTTP_401_UNAUTHORIZED,
                )
            if not existing.is_active:
                return Response(
                    {"error": "This account is inactive."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            if existing.telegram_id is not None and existing.telegram_id != tg_id:
                return Response(
                    {"error": "This email account is already linked to a different Telegram account."},
                    status=status.HTTP_409_CONFLICT,
                )
            if User.objects.filter(telegram_id=tg_id).exclude(pk=existing.pk).exists():
                return Response(
                    {"error": "This Telegram account is already linked to another user."},
                    status=status.HTTP_409_CONFLICT,
                )

            existing.telegram_id = tg_id
            existing.telegram_username = tg_username or existing.telegram_username
            existing.save(update_fields=["telegram_id", "telegram_username", "updated_at"])
            sync_telegram_profile_data(existing, tg_data)
            return _jwt_response_for_user(existing, {"linked": True, "created": False})

        if action == "link_google":
            access_token = request.data.get("access_token") or ""
            try:
                google_info = verify_google_access_token(access_token)
            except ValueError as exc:
                return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

            existing_sa = SocialAccount.objects.filter(
                provider="google", uid=google_info["uid"]
            ).select_related("user").first()
            existing = (
                existing_sa.user
                if existing_sa
                else User.objects.filter(email__iexact=google_info["email"]).first()
            )

            if existing:
                if not existing.is_active:
                    return Response(
                        {"error": "This account is inactive."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                if existing.telegram_id is not None and existing.telegram_id != tg_id:
                    return Response(
                        {"error": "This Google account is already linked to a different Telegram account."},
                        status=status.HTTP_409_CONFLICT,
                    )
                if User.objects.filter(telegram_id=tg_id).exclude(pk=existing.pk).exists():
                    return Response(
                        {"error": "This Telegram account is already linked to another user."},
                        status=status.HTTP_409_CONFLICT,
                    )
                existing.telegram_id = tg_id
                existing.telegram_username = tg_username or existing.telegram_username
                existing.save(update_fields=["telegram_id", "telegram_username", "updated_at"])
                attach_google_to_user(existing, google_info)
                sync_telegram_profile_data(existing, tg_data)
                return _jwt_response_for_user(existing, {"linked": True, "created": False})

            # Brand new user with both Google and Telegram linked at once
            new_user = User.objects.create_user(
                email=google_info["email"],
                telegram_id=tg_id,
                telegram_username=tg_username,
            )
            attach_google_to_user(new_user, google_info)
            sync_telegram_profile_data(new_user, tg_data)
            return _jwt_response_for_user(
                new_user,
                {"linked": True, "created": True},
                http_status=status.HTTP_201_CREATED,
            )

        if action == "link_otp_request":
            email = (request.data.get("email") or "").lower().strip()
            if not email:
                return Response({"error": "Email is required."}, status=status.HTTP_400_BAD_REQUEST)
            existing = User.objects.filter(email__iexact=email).first()
            if not existing:
                return Response(
                    {"error": "No existing account found with this email."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            send_otp_email(existing.email)
            return Response({"message": "Verification code sent to your email."})

        if action == "link_otp_verify":
            email = (request.data.get("email") or "").lower().strip()
            otp_code = str(request.data.get("otp") or "").strip()
            if not email or not otp_code:
                return Response(
                    {"error": "Email and OTP code are required."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            otp_record = OTPRequest.objects.filter(email__iexact=email).order_by("-created_at").first()
            if not otp_record or not otp_record.check_and_consume_attempt(otp_code):
                return Response(
                    {"error": "Invalid or expired OTP code."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            existing = User.objects.filter(email__iexact=email).first()
            if not existing:
                return Response(
                    {"error": "No existing account found with this email."},
                    status=status.HTTP_404_NOT_FOUND,
                )
            if not existing.is_active:
                return Response(
                    {"error": "This account is inactive."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            if existing.telegram_id is not None and existing.telegram_id != tg_id:
                return Response(
                    {"error": "This email account is already linked to a different Telegram account."},
                    status=status.HTTP_409_CONFLICT,
                )
            if User.objects.filter(telegram_id=tg_id).exclude(pk=existing.pk).exists():
                return Response(
                    {"error": "This Telegram account is already linked to another user."},
                    status=status.HTTP_409_CONFLICT,
                )

            existing.telegram_id = tg_id
            existing.telegram_username = tg_username or existing.telegram_username
            existing.save(update_fields=["telegram_id", "telegram_username", "updated_at"])
            otp_record.delete()
            sync_telegram_profile_data(existing, tg_data)
            return _jwt_response_for_user(existing, {"linked": True, "created": False})

        return Response(
            {"error": "Invalid action. Expected create, link_password, link_google, link_otp_request, or link_otp_verify."},
            status=status.HTTP_400_BAD_REQUEST,
        )


class TelegramOTPRequestView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        raw_id = request.data.get("telegram_id")
        try:
            tg_id = int(raw_id)
            if tg_id <= 0:
                raise ValueError
        except (TypeError, ValueError):
            return Response(
                {"error": "Please enter a valid numeric Telegram ID."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            send_telegram_otp(tg_id)
        except TelegramDeliveryError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response({"message": "Verification code sent to your Telegram account."})


class TelegramOTPVerifyView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        raw_id = request.data.get("telegram_id")
        otp_code = str(request.data.get("otp") or "").strip()

        try:
            tg_id = int(raw_id)
            if tg_id <= 0:
                raise ValueError
        except (TypeError, ValueError):
            return Response(
                {"error": "Valid numeric Telegram ID is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not otp_code:
            return Response({"error": "OTP code is required."}, status=status.HTTP_400_BAD_REQUEST)

        otp_record = TelegramOTPRequest.objects.filter(telegram_id=tg_id).first()
        if not otp_record or not otp_record.check_and_consume_attempt(otp_code):
            return Response(
                {"error": "Invalid or expired Telegram verification code."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        tg_data = {
            "telegram_id": tg_id,
            "first_name": "",
            "last_name": "",
            "username": "",
            "photo_url": "",
        }

        if request.user and request.user.is_authenticated:
            confirm_merge = bool(request.data.get("confirm_merge"))
            resp = _link_telegram_to_authenticated_user(
                request.user, tg_data, confirm_merge=confirm_merge
            )
            if resp.status_code in (200, 201):
                otp_record.delete()
            return resp

        otp_record.delete()

        existing_user = User.objects.filter(telegram_id=tg_id).first()
        if existing_user:
            if not existing_user.is_active:
                return Response(
                    {"error": "This account is inactive."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            return _jwt_response_for_user(existing_user, {"created": False, "linked": True})

        if bool(request.data.get("create_if_missing")):
            new_user = User.objects.create_user(telegram_id=tg_id)
            sync_telegram_profile_data(new_user, tg_data)
            return _jwt_response_for_user(
                new_user, {"created": True}, http_status=status.HTTP_201_CREATED
            )

        telegram_token = create_telegram_pending_token(tg_data)
        return Response(
            {
                "status": "linking_required",
                "requires_linking_choice": True,
                "telegram_token": telegram_token,
                "telegram_profile": {
                    "telegram_id": tg_id,
                    "first_name": "",
                    "last_name": "",
                    "username": "",
                    "photo_url": "",
                },
            },
            status=status.HTTP_200_OK,
        )


class AuthConnectionsView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        return Response(_connections_payload(request.user))


class TelegramLinkView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        try:
            tg_data = _extract_verified_telegram_data(request.data)
        except TelegramAuthError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        confirm_merge = bool(request.data.get("confirm_merge"))
        return _link_telegram_to_authenticated_user(
            request.user, tg_data, confirm_merge=confirm_merge
        )


class TelegramUnlinkView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        user = request.user
        if user.telegram_id is None:
            return Response(
                {"error": "No Telegram account is currently linked."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        has_google = SocialAccount.objects.filter(user=user, provider="google").exists()
        has_email_password = bool(user.email) and user.has_usable_password()
        if not (has_google or has_email_password):
            return Response(
                {
                    "error": "Add an email & password or link a Google account before unlinking Telegram so you don't lose access to your account."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        user.telegram_id = None
        user.telegram_username = None
        user.save(update_fields=["telegram_id", "telegram_username", "updated_at"])
        cache.delete(f"user_profile:{user.id}")
        cache.delete(f"user_account:{user.id}")

        return Response(
            {
                "message": "Telegram account unlinked.",
                "user": SelfUserSerializer(user).data,
                "connections": _connections_payload(user),
            }
        )


class GoogleLinkView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        access_token = request.data.get("access_token") or ""
        confirm_merge = bool(request.data.get("confirm_merge"))

        try:
            google_info = verify_google_access_token(access_token)
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        email = google_info["email"]
        uid = google_info["uid"]
        user = request.user

        # Check if this Google account or email already belongs to another user
        other_sa = (
            SocialAccount.objects.filter(provider="google", uid=uid)
            .exclude(user=user)
            .select_related("user")
            .first()
        )
        other_by_email = User.objects.filter(email__iexact=email).exclude(pk=user.pk).first()
        other_user = other_sa.user if other_sa else other_by_email

        if other_user:
            if (
                user.telegram_id is not None
                and other_user.telegram_id is not None
                and user.telegram_id != other_user.telegram_id
            ):
                return Response(
                    {"error": "This Google account is already linked to a different Telegram account."},
                    status=status.HTTP_409_CONFLICT,
                )

            if not confirm_merge:
                return _conflict_merge_response(
                    other_user,
                    f"An account with {email} already exists. Merge your current session with it to avoid duplicate accounts?",
                    "EMAIL_ALREADY_EXISTS",
                )

            # Merge current user into existing email/Google account (preserving workspace data and Telegram ID)
            target = merge_users(user, other_user)
            attach_google_to_user(target, google_info)
            return _jwt_response_for_user(
                target,
                {
                    "linked": True,
                    "merged": True,
                    "connections": _connections_payload(target),
                },
            )

        if user.email and user.email.lower() != email:
            return Response(
                {
                    "error": f"Your account email ({user.email}) does not match this Google account ({email})."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        attach_google_to_user(user, google_info)
        return Response(
            {
                "message": "Google account linked successfully.",
                "linked": True,
                "user": SelfUserSerializer(user).data,
                "connections": _connections_payload(user),
            }
        )


class EmailLinkRequestView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        email = (request.data.get("email") or "").lower().strip()
        if not email:
            return Response({"error": "Email is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            validate_email(email)
        except DjangoValidationError:
            return Response({"error": "Please enter a valid email address."}, status=status.HTTP_400_BAD_REQUEST)

        user = request.user
        if user.email and user.email.lower() == email:
            return Response(
                {"error": "This email is already linked to your account."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if user.email and user.email.lower() != email:
            return Response(
                {"error": "Your account already has a verified email address."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        other_user = User.objects.filter(email__iexact=email).exclude(pk=user.pk).first()
        if (
            other_user
            and user.telegram_id is not None
            and other_user.telegram_id is not None
            and other_user.telegram_id != user.telegram_id
        ):
            return Response(
                {"error": "This email is already linked to a different Telegram account."},
                status=status.HTTP_409_CONFLICT,
            )

        send_otp_email(email)
        return Response(
            {
                "message": "Verification code sent to your email.",
                "email_exists_on_other_account": bool(other_user),
            }
        )


class EmailLinkConfirmView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        email = (request.data.get("email") or "").lower().strip()
        otp_code = str(request.data.get("otp") or "").strip()
        password = request.data.get("password") or ""
        confirm_merge = bool(request.data.get("confirm_merge"))

        if not email or not otp_code:
            return Response(
                {"error": "Email and OTP code are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        otp_record = OTPRequest.objects.filter(email__iexact=email).order_by("-created_at").first()
        if not otp_record or not otp_record.check_and_consume_attempt(otp_code):
            return Response(
                {"error": "Invalid or expired OTP code."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = request.user
        if user.email and user.email.lower() != email:
            return Response(
                {"error": "Your account already has a different email address."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        other_user = User.objects.filter(email__iexact=email).exclude(pk=user.pk).first()
        if other_user:
            if (
                user.telegram_id is not None
                and other_user.telegram_id is not None
                and other_user.telegram_id != user.telegram_id
            ):
                return Response(
                    {"error": "This email is already linked to a different Telegram account."},
                    status=status.HTTP_409_CONFLICT,
                )
            if not confirm_merge:
                return _conflict_merge_response(
                    other_user,
                    f"An account with {email} already exists. Confirm merge to link Telegram with that account.",
                    "EMAIL_ALREADY_EXISTS",
                )
            otp_record.delete()
            target = merge_users(user, other_user)
            return _jwt_response_for_user(
                target,
                {
                    "linked": True,
                    "merged": True,
                    "connections": _connections_payload(target),
                },
            )

        # Linking a brand-new email to a Telegram-only user
        if not password and not user.has_usable_password():
            return Response(
                {"error": "Please provide a password to secure your email login."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if password:
            try:
                validate_password(password, user=user)
            except DjangoValidationError as exc:
                return Response({"error": list(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)
            user.set_password(password)

        user.email = email
        user.save()
        otp_record.delete()
        cache.delete(f"user_profile:{user.id}")
        cache.delete(f"user_account:{user.id}")

        return Response(
            {
                "message": "Email linked successfully.",
                "linked": True,
                "user": SelfUserSerializer(user).data,
                "connections": _connections_payload(user),
            }
        )


class SetPasswordView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        user = request.user
        if user.has_usable_password():
            return Response(
                {"error": "You already have a password set. Use the change password endpoint instead."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        new_password1 = request.data.get("new_password1") or ""
        new_password2 = request.data.get("new_password2") or ""
        if not new_password1 or new_password1 != new_password2:
            return Response(
                {"error": "Passwords must match and cannot be empty."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            validate_password(new_password1, user=user)
        except DjangoValidationError as exc:
            return Response({"error": list(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(new_password1)
        user.save(update_fields=["password", "updated_at"])
        cache.delete(f"user_account:{user.id}")
        return Response({"message": "Password set successfully."})


class RequestOTPView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        email = (request.data.get("email") or "").lower().strip()
        if not email:
            return Response({"error": "Email is required"}, status=status.HTTP_400_BAD_REQUEST)

        user = User.objects.filter(email__iexact=email).first()
        if not user:
            return Response({"error": "User not found"}, status=status.HTTP_404_NOT_FOUND)

        send_otp_email(user.email)
        return Response({"message": "OTP sent successfully"})


class VerifyOTPView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        email = (request.data.get("email") or "").lower().strip()
        otp_code = str(request.data.get("otp") or "").strip()

        otp_record = OTPRequest.objects.filter(email__iexact=email).order_by("-created_at").first()
        if not otp_record:
            return Response({"error": "Request new OTP"}, status=status.HTTP_400_BAD_REQUEST)

        if otp_record.check_and_consume_attempt(otp_code):
            otp_record.is_verified = True
            otp_record.save(update_fields=["is_verified"])
            return Response({"message": "OTP Verified Successfully"})
        return Response({"error": "Invalid or expired OTP"}, status=status.HTTP_400_BAD_REQUEST)


class ResetPasswordView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        email = (request.data.get("email") or "").lower().strip()
        new_password = request.data.get("new_password") or ""

        otp_record = OTPRequest.objects.filter(email__iexact=email).order_by("-created_at").first()
        if not otp_record or not otp_record.is_verified or not otp_record.is_valid():
            return Response({"error": "Please verify OTP first"}, status=403)

        user = User.objects.filter(email__iexact=email).first()
        if not user:
            return Response({"error": "User not found"}, status=status.HTTP_404_NOT_FOUND)

        try:
            validate_password(new_password, user=user)
        except DjangoValidationError as exc:
            return Response({"error": list(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(new_password)
        user.save(update_fields=["password", "updated_at"])
        otp_record.delete()

        return Response({"message": "Password reset successfully"})


class TelegramWebhookView(APIView):
    """
    Receives Telegram Bot updates so users opening the bot get a 1-click Mini App
    launcher pointing to FRONTEND_URL (https://workspace.mercanest.tech) and /id helper.
    """
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        import hmac as _hmac
        import requests as _requests

        expected_secret = (getattr(settings, "TELEGRAM_WEBHOOK_SECRET", None) or "").strip()
        if expected_secret:
            provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
            if not _hmac.compare_digest(expected_secret, provided):
                return Response({"error": "Unauthorized"}, status=status.HTTP_403_FORBIDDEN)

        token = get_telegram_bot_token()
        if not token:
            return Response({"ok": True})

        update = request.data if isinstance(request.data, dict) else {}
        message = update.get("message") or update.get("edited_message") or {}
        chat = message.get("chat") or {}
        chat_id = chat.get("id")
        text = (message.get("text") or "").strip()

        if not chat_id or not text:
            return Response({"ok": True})

        frontend_url = getattr(settings, "FRONTEND_URL", "https://workspace.mercanest.tech").rstrip("/")
        reply_payload = None

        if text.startswith("/start"):
            reply_payload = {
                "chat_id": chat_id,
                "text": (
                    "Welcome to Workspace!\n\n"
                    "Tap the button below to open your workspace directly inside Telegram, "
                    "or send /id to view your numeric Telegram ID for manual account linking."
                ),
                "reply_markup": {
                    "inline_keyboard": [
                        [
                            {
                                "text": "Open Workspace App",
                                "web_app": {"url": frontend_url},
                            }
                        ]
                    ]
                },
            }
        elif text.startswith("/id"):
            reply_payload = {
                "chat_id": chat_id,
                "text": f"Your numeric Telegram ID is: {chat_id}",
            }

        if reply_payload:
            try:
                _requests.post(
                    f"https://api.telegram.org/bot{token}/sendMessage",
                    json=reply_payload,
                    timeout=5,
                )
            except Exception:
                pass

        return Response({"ok": True})
