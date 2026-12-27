from django.urls import path, include
from api.views.auth_views import (
    AuthConnectionsView,
    EmailLinkConfirmView,
    EmailLinkRequestView,
    GoogleLinkView,
    GoogleLogin,
    RequestOTPView,
    ResetPasswordView,
    SetPasswordView,
    TelegramCompleteAuthView,
    TelegramConfigView,
    TelegramLinkView,
    TelegramLoginView,
    TelegramOTPRequestView,
    TelegramOTPVerifyView,
    TelegramUnlinkView,
    TelegramWebhookView,
    VerifyOTPView,
)
from rest_framework_simplejwt.views import TokenRefreshView, TokenVerifyView

urlpatterns = [
    # 1. Standard Auth (Login, Logout, Password Change, User details)
    path("", include("dj_rest_auth.urls")),

    # 2. Registration (Uses CustomRegisterSerializer)
    path("registration/", include("dj_rest_auth.registration.urls")),

    # 3. Google Auth & Linking
    path("google/", GoogleLogin.as_view(), name="google_login"),
    path("google/link/", GoogleLinkView.as_view(), name="google_link"),

    # 4. Telegram Auth & Linking
    path("telegram/config/", TelegramConfigView.as_view(), name="telegram_config"),
    path("telegram/", TelegramLoginView.as_view(), name="telegram_login"),
    path("telegram/complete/", TelegramCompleteAuthView.as_view(), name="telegram_complete"),
    path("telegram/otp/request/", TelegramOTPRequestView.as_view(), name="telegram_otp_request"),
    path("telegram/otp/verify/", TelegramOTPVerifyView.as_view(), name="telegram_otp_verify"),
    path("telegram/link/", TelegramLinkView.as_view(), name="telegram_link"),
    path("telegram/unlink/", TelegramUnlinkView.as_view(), name="telegram_unlink"),
    path("telegram/webhook/", TelegramWebhookView.as_view(), name="telegram_webhook"),

    # 5. Connected Accounts & Email/Password Linking
    path("connections/", AuthConnectionsView.as_view(), name="auth_connections"),
    path("email/link/request/", EmailLinkRequestView.as_view(), name="email_link_request"),
    path("email/link/confirm/", EmailLinkConfirmView.as_view(), name="email_link_confirm"),
    path("password/set/", SetPasswordView.as_view(), name="password_set"),

    # 6. Token Management
    path("token/refresh/", TokenRefreshView.as_view(), name="token_refresh"),
    path("token/verify/", TokenVerifyView.as_view(), name="token_verify"),

    # 7. OTP Password Reset
    path("otp/request/", RequestOTPView.as_view(), name="otp_request"),
    path("otp/verify/", VerifyOTPView.as_view(), name="otp_verify"),
    path("password-reset/", ResetPasswordView.as_view(), name="password_reset"),
]
