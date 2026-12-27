import hashlib
import hmac
import time
from unittest.mock import MagicMock, patch

import pytest
from allauth.socialaccount.models import SocialAccount
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APIClient

from apps.users.models import OTPRequest, TelegramOTPRequest
from apps.workspace.models import Workspace, WorkspaceMember

User = get_user_model()

TEST_BOT_TOKEN = "123456:TEST-TELEGRAM-BOT-TOKEN"


@pytest.fixture(autouse=True)
def clear_throttle_cache():
    cache.clear()
    yield
    cache.clear()


def sign_telegram_payload(payload: dict, bot_token: str = TEST_BOT_TOKEN) -> dict:
    data = {k: v for k, v in payload.items() if k != "hash" and v is not None and v != ""}
    check_string = "\n".join(f"{k}={data[k]}" for k in sorted(data.keys()))
    secret_key = hashlib.sha256(bot_token.encode("utf-8")).digest()
    digest = hmac.new(secret_key, check_string.encode("utf-8"), hashlib.sha256).hexdigest()
    return {**data, "hash": digest}


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN, TELEGRAM_BOT_USERNAME="test_ws_bot")
def test_telegram_only_signup_and_relogin_avoids_duplicate():
    client = APIClient()
    payload = sign_telegram_payload(
        {
            "id": 555000111222,
            "first_name": "Alice",
            "last_name": "Wonder",
            "username": "alice_tg",
            "auth_date": int(time.time()),
        }
    )

    # First login prompts choice to either create or link
    resp = client.post("/api/auth/telegram/", payload, format="json")
    assert resp.status_code == 200
    assert resp.data["requires_linking_choice"] is True
    assert resp.data["telegram_token"]
    assert User.objects.count() == 0

    # User chooses to create a Telegram-only account
    complete_resp = client.post(
        "/api/auth/telegram/complete/",
        {"telegram_token": resp.data["telegram_token"], "action": "create"},
        format="json",
    )
    assert complete_resp.status_code == 201
    assert complete_resp.data["access"]
    assert complete_resp.data["user"]["telegram_id"] == 555000111222
    assert complete_resp.data["user"]["telegram_username"] == "alice_tg"
    assert complete_resp.data["user"]["email"] is None
    assert complete_resp.data["user"]["has_password"] is False
    assert User.objects.count() == 1

    # Second login with same Telegram ID signs right in without creating a duplicate
    relogin_resp = client.post("/api/auth/telegram/", payload, format="json")
    assert relogin_resp.status_code == 200
    assert relogin_resp.data["access"]
    assert relogin_resp.data["user"]["id"] == complete_resp.data["user"]["id"]
    assert User.objects.count() == 1


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN)
def test_telegram_invalid_signature_and_expired_rejected():
    client = APIClient()

    bad_payload = {
        "id": 12345,
        "first_name": "Eve",
        "auth_date": int(time.time()),
        "hash": "0" * 64,
    }
    resp = client.post("/api/auth/telegram/", bad_payload, format="json")
    assert resp.status_code == 400
    assert "signature" in resp.data["error"].lower()

    expired_payload = sign_telegram_payload(
        {
            "id": 12345,
            "first_name": "Eve",
            "auth_date": int(time.time()) - 200000,
        }
    )
    resp2 = client.post("/api/auth/telegram/", expired_payload, format="json")
    assert resp2.status_code == 400
    assert "expired" in resp2.data["error"].lower()


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN)
def test_telegram_first_login_link_to_existing_email_password_account():
    existing_user = User.objects.create_user(
        email="alice@example.com", password="StrongPassword123!"
    )
    client = APIClient()

    payload = sign_telegram_payload(
        {
            "id": 999888777,
            "first_name": "Alice",
            "username": "alice_linked",
            "auth_date": int(time.time()),
        }
    )
    step1 = client.post("/api/auth/telegram/", payload, format="json")
    assert step1.status_code == 200
    tg_token = step1.data["telegram_token"]

    step2 = client.post(
        "/api/auth/telegram/complete/",
        {
            "telegram_token": tg_token,
            "action": "link_password",
            "email": "ALICE@example.com",
            "password": "StrongPassword123!",
        },
        format="json",
    )
    assert step2.status_code == 200
    assert step2.data["linked"] is True
    assert step2.data["user"]["id"] == str(existing_user.id)
    assert step2.data["user"]["telegram_id"] == 999888777
    assert User.objects.count() == 1


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN)
def test_telegram_first_login_link_to_existing_google_account():
    google_user = User.objects.create_user(email="guser@example.com")
    SocialAccount.objects.create(
        user=google_user,
        provider="google",
        uid="google-uid-1",
        extra_data={"email": "guser@example.com", "given_name": "G", "family_name": "User"},
    )

    client = APIClient()
    payload = sign_telegram_payload(
        {
            "id": 777666555,
            "username": "g_tg",
            "auth_date": int(time.time()),
        }
    )
    step1 = client.post("/api/auth/telegram/", payload, format="json")
    tg_token = step1.data["telegram_token"]

    mock_resp = MagicMock()
    mock_resp.ok = True
    mock_resp.json.return_value = {
        "sub": "google-uid-1",
        "email": "guser@example.com",
        "email_verified": True,
        "given_name": "G",
        "family_name": "User",
    }

    with patch("apps.users.utils.telegram_auth.requests.get", return_value=mock_resp):
        step2 = client.post(
            "/api/auth/telegram/complete/",
            {
                "telegram_token": tg_token,
                "action": "link_google",
                "access_token": "fake-google-token",
            },
            format="json",
        )

    assert step2.status_code == 200
    assert step2.data["user"]["id"] == str(google_user.id)
    assert step2.data["user"]["telegram_id"] == 777666555
    assert User.objects.count() == 1


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN)
def test_authenticated_user_auto_links_telegram_and_can_unlink():
    user = User.objects.create_user(email="autolink@example.com", password="Password123!")
    client = APIClient()
    client.force_authenticate(user=user)

    payload = sign_telegram_payload(
        {
            "id": 314159265,
            "username": "pi_user",
            "auth_date": int(time.time()),
        }
    )
    # Posting to /api/auth/telegram/ while authenticated auto-links
    resp = client.post("/api/auth/telegram/", payload, format="json")
    assert resp.status_code == 200
    assert resp.data["auto_linked"] is True
    user.refresh_from_db()
    assert user.telegram_id == 314159265
    assert user.telegram_username == "pi_user"

    # Unlink works because user has email + password
    unlink_resp = client.post("/api/auth/telegram/unlink/", {}, format="json")
    assert unlink_resp.status_code == 200
    user.refresh_from_db()
    assert user.telegram_id is None


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN)
def test_telegram_only_user_cannot_unlink_telegram_until_other_method_added():
    tg_user = User.objects.create_user(telegram_id=444555666)
    client = APIClient()
    client.force_authenticate(user=tg_user)

    resp = client.post("/api/auth/telegram/unlink/", {}, format="json")
    assert resp.status_code == 400

    # Link email + password via OTP
    with patch("api.views.auth_views.send_otp_email") as mock_send:
        req_resp = client.post(
            "/api/auth/email/link/request/",
            {"email": "nowhasemail@example.com"},
            format="json",
        )
        assert req_resp.status_code == 200
        mock_send.assert_called_once_with("nowhasemail@example.com")

    OTPRequest.objects.create(email="nowhasemail@example.com", otp_code="654321")
    conf_resp = client.post(
        "/api/auth/email/link/confirm/",
        {
            "email": "nowhasemail@example.com",
            "otp": "654321",
            "password": "NewStrongPassword123!",
        },
        format="json",
    )
    assert conf_resp.status_code == 200
    tg_user.refresh_from_db()
    assert tg_user.email == "nowhasemail@example.com"
    assert tg_user.has_usable_password() is True

    # Now unlinking Telegram is allowed
    unlink_resp = client.post("/api/auth/telegram/unlink/", {}, format="json")
    assert unlink_resp.status_code == 200
    tg_user.refresh_from_db()
    assert tg_user.telegram_id is None


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN)
def test_duplicate_telegram_account_merge_preserves_workspaces():
    email_user = User.objects.create_user(email="bob@example.com", password="Password123!")
    tg_only_user = User.objects.create_user(telegram_id=888999000, telegram_username="bob_tg")

    ws1 = Workspace.objects.create(name="Email WS", owner=email_user)
    WorkspaceMember.objects.create(workspace=ws1, user=email_user, role="owner")

    ws2 = Workspace.objects.create(name="Telegram WS", owner=tg_only_user)
    WorkspaceMember.objects.create(workspace=ws2, user=tg_only_user, role="owner")

    client = APIClient()
    client.force_authenticate(user=email_user)

    payload = sign_telegram_payload(
        {
            "id": 888999000,
            "username": "bob_tg",
            "auth_date": int(time.time()),
        }
    )

    # Without confirm_merge, returns 409 conflict with merge metadata
    conflict_resp = client.post("/api/auth/telegram/link/", payload, format="json")
    assert conflict_resp.status_code == 409
    assert conflict_resp.data["can_merge"] is True
    assert conflict_resp.data["code"] == "TELEGRAM_ALREADY_LINKED"

    # With confirm_merge=True, merges duplicate account into email_user
    merge_resp = client.post(
        "/api/auth/telegram/link/",
        {**payload, "confirm_merge": True},
        format="json",
    )
    assert merge_resp.status_code == 200
    assert merge_resp.data["merged"] is True
    assert merge_resp.data["user"]["id"] == str(email_user.id)
    assert merge_resp.data["user"]["telegram_id"] == 888999000

    assert not User.objects.filter(pk=tg_only_user.pk).exists()
    ws2.refresh_from_db()
    assert ws2.owner == email_user
    assert WorkspaceMember.objects.filter(workspace=ws2, user=email_user, role="owner").exists()


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN)
def test_manual_telegram_bot_otp_auth_and_link():
    client = APIClient()
    mock_resp = MagicMock()
    mock_resp.ok = True

    with patch("apps.users.utils.telegram_auth.requests.post", return_value=mock_resp):
        req = client.post(
            "/api/auth/telegram/otp/request/",
            {"telegram_id": 222333444},
            format="json",
        )
    assert req.status_code == 200
    otp_record = TelegramOTPRequest.objects.get(telegram_id=222333444)

    # Verify creates user if create_if_missing=True
    verify = client.post(
        "/api/auth/telegram/otp/verify/",
        {
            "telegram_id": 222333444,
            "otp": otp_record.otp_code,
            "create_if_missing": True,
        },
        format="json",
    )
    assert verify.status_code == 201
    assert verify.data["user"]["telegram_id"] == 222333444
    assert not TelegramOTPRequest.objects.filter(telegram_id=222333444).exists()


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN)
def test_telegram_first_login_link_via_email_otp():
    google_only_user = User.objects.create_user(email="nopass@example.com")
    client = APIClient()

    payload = sign_telegram_payload(
        {
            "id": 111222333,
            "username": "nopass_tg",
            "auth_date": int(time.time()),
        }
    )
    step1 = client.post("/api/auth/telegram/", payload, format="json")
    tg_token = step1.data["telegram_token"]

    with patch("api.views.auth_views.send_otp_email") as mock_send:
        otp_req = client.post(
            "/api/auth/telegram/complete/",
            {
                "telegram_token": tg_token,
                "action": "link_otp_request",
                "email": "nopass@example.com",
            },
            format="json",
        )
        assert otp_req.status_code == 200
        mock_send.assert_called_once_with("nopass@example.com")

    OTPRequest.objects.create(email="nopass@example.com", otp_code="112233")
    otp_verify = client.post(
        "/api/auth/telegram/complete/",
        {
            "telegram_token": tg_token,
            "action": "link_otp_verify",
            "email": "nopass@example.com",
            "otp": "112233",
        },
        format="json",
    )
    assert otp_verify.status_code == 200
    assert otp_verify.data["user"]["id"] == str(google_only_user.id)
    assert otp_verify.data["user"]["telegram_id"] == 111222333


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN)
def test_telegram_user_merges_with_existing_account_via_google_link_and_sets_password():
    existing_email_user = User.objects.create_user(email="merge_me@example.com")
    tg_user = User.objects.create_user(telegram_id=666777888, telegram_username="tg_merger")
    ws = Workspace.objects.create(name="TG Owned WS", owner=tg_user)
    WorkspaceMember.objects.create(workspace=ws, user=tg_user, role="owner")

    client = APIClient()
    client.force_authenticate(user=tg_user)

    mock_resp = MagicMock()
    mock_resp.ok = True
    mock_resp.json.return_value = {
        "sub": "google-merge-uid",
        "email": "merge_me@example.com",
        "email_verified": True,
        "given_name": "Merge",
        "family_name": "User",
    }

    with patch("apps.users.utils.telegram_auth.requests.get", return_value=mock_resp):
        # First attempt detects existing account and asks to confirm merge
        conflict = client.post(
            "/api/auth/google/link/",
            {"access_token": "fake-token"},
            format="json",
        )
        assert conflict.status_code == 409
        assert conflict.data["can_merge"] is True

        # Confirmed merge combines into existing_email_user and preserves workspace + telegram_id
        merged = client.post(
            "/api/auth/google/link/",
            {"access_token": "fake-token", "confirm_merge": True},
            format="json",
        )

    assert merged.status_code == 200
    assert merged.data["merged"] is True
    assert merged.data["user"]["id"] == str(existing_email_user.id)
    assert merged.data["user"]["telegram_id"] == 666777888
    assert not User.objects.filter(pk=tg_user.pk).exists()
    ws.refresh_from_db()
    assert ws.owner == existing_email_user

    # Now authenticate as merged user and check /connections/ + /password/set/
    existing_email_user.refresh_from_db()
    client.force_authenticate(user=existing_email_user)
    conn_resp = client.get("/api/auth/connections/")
    assert conn_resp.status_code == 200
    assert conn_resp.data["email"] == "merge_me@example.com"
    assert conn_resp.data["google_connected"] is True
    assert conn_resp.data["telegram_connected"] is True
    assert conn_resp.data["has_password"] is False

    set_pwd = client.post(
        "/api/auth/password/set/",
        {"new_password1": "VeryStrongPass!99", "new_password2": "VeryStrongPass!99"},
        format="json",
    )
    assert set_pwd.status_code == 200
    existing_email_user.refresh_from_db()
    assert existing_email_user.has_usable_password() is True


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN, FRONTEND_URL="https://workspace.mercanest.tech")
def test_telegram_mini_app_init_data_auth():
    import json
    from urllib.parse import urlencode

    user_json = json.dumps(
        {
            "id": 918273645,
            "first_name": "Mini",
            "last_name": "App",
            "username": "mini_app_user",
        }
    )
    fields = {
        "auth_date": str(int(time.time())),
        "query_id": "AAHdF6IQAAAAAN0XohDhrOrc",
        "user": user_json,
    }
    check_string = "\n".join(f"{k}={fields[k]}" for k in sorted(fields.keys()))
    secret_key = hmac.new(b"WebAppData", TEST_BOT_TOKEN.encode("utf-8"), hashlib.sha256).digest()
    digest = hmac.new(secret_key, check_string.encode("utf-8"), hashlib.sha256).hexdigest()
    init_data = urlencode({**fields, "hash": digest})

    client = APIClient()
    resp = client.post("/api/auth/telegram/", {"init_data": init_data}, format="json")
    assert resp.status_code == 200
    assert resp.data["requires_linking_choice"] is True
    assert resp.data["telegram_profile"]["telegram_id"] == 918273645
    assert resp.data["telegram_profile"]["username"] == "mini_app_user"


@pytest.mark.django_db
@override_settings(
    TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN,
    TELEGRAM_WEBHOOK_SECRET="my-webhook-secret",
    FRONTEND_URL="https://workspace.mercanest.tech",
)
def test_telegram_webhook_start_and_secret_check():
    client = APIClient()

    unauth = client.post(
        "/api/auth/telegram/webhook/",
        {"message": {"chat": {"id": 12345}, "text": "/start"}},
        format="json",
    )
    assert unauth.status_code == 403

    mock_resp = MagicMock()
    mock_resp.ok = True
    with patch("requests.post", return_value=mock_resp) as mock_post:
        ok_resp = client.post(
            "/api/auth/telegram/webhook/",
            {"message": {"chat": {"id": 12345}, "text": "/start"}},
            format="json",
            HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN="my-webhook-secret",
        )
    assert ok_resp.status_code == 200
    sent_json = mock_post.call_args.kwargs["json"]
    assert sent_json["chat_id"] == 12345
    assert sent_json["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"] == "https://workspace.mercanest.tech"


@pytest.mark.django_db
def test_otp_lockout_after_five_failed_attempts():
    OTPRequest.objects.create(email="lock@example.com", otp_code="123456")
    client = APIClient()

    for _ in range(5):
        resp = client.post(
            "/api/auth/otp/verify/",
            {"email": "lock@example.com", "otp": "000000"},
            format="json",
        )
        assert resp.status_code == 400

    # Even the correct code is now rejected because record was deleted after 5 failures
    assert not OTPRequest.objects.filter(email="lock@example.com").exists()
    final_resp = client.post(
        "/api/auth/otp/verify/",
        {"email": "lock@example.com", "otp": "123456"},
        format="json",
    )
    assert final_resp.status_code == 400


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN=TEST_BOT_TOKEN, FRONTEND_URL="https://workspace.mercanest.tech")
def test_invite_telegram_only_user_by_username_and_delete_account():
    owner = User.objects.create_user(email="owner_ws@example.com", password="Password123!")
    tg_member = User.objects.create_user(telegram_id=102030405, telegram_username="tg_invitee")
    ws = Workspace.objects.create(name="Team WS", owner=owner)
    WorkspaceMember.objects.create(workspace=ws, user=owner, role="owner")

    client = APIClient()
    client.force_authenticate(user=owner)

    with patch("apps.notifications.notification_services.NotificationService.send_telegram_push") as mock_tg_push, \
         patch("apps.notifications.notification_services.NotificationService.send_external_push"):
        invite_resp = client.post(
            f"/api/workspaces/{ws.id}/invite/",
            {"identifier": "@tg_invitee", "role": "member"},
            format="json",
        )
    assert invite_resp.status_code == 201
    mock_tg_push.assert_called_once()

    # Telegram-only user can accept the invitation even with email=None
    client.force_authenticate(user=tg_member)
    invite_id = invite_resp.data["id"]
    accept_resp = client.post(f"/api/workspaces/invites/{invite_id}/accept/", {}, format="json")
    assert accept_resp.status_code == 200
    assert WorkspaceMember.objects.filter(workspace=ws, user=tg_member).exists()

    # UserAccountDeleteView works
    del_resp = client.delete("/api/user/account/delete/")
    assert del_resp.status_code == 204
    assert not User.objects.filter(pk=tg_member.pk).exists()


@pytest.mark.django_db
@override_settings(TELEGRAM_BOT_TOKEN="9011412637:TEST-SECRET-TOKEN", TELEGRAM_BOT_USERNAME="ws_test_bot")
def test_telegram_config_returns_bot_id_without_secret():
    client = APIClient()
    resp = client.get("/api/auth/telegram/config/")
    assert resp.status_code == 200
    assert resp.data["enabled"] is True
    assert resp.data["bot_id"] == "9011412637"
    assert resp.data["bot_username"] == "ws_test_bot"
    assert "TEST-SECRET-TOKEN" not in str(resp.data)
