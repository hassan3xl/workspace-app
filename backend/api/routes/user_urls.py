from django.urls import path
from api.views.user_views import (
    UserAccountDeleteView,
    UserAccountSuspendView,
    UserAccountView,
    UserProfileAvatarView,
    UserProfileView,
)

urlpatterns = [
    path("profile/", UserProfileView.as_view(), name="user-profile"),
    path("profile/avatar/", UserProfileAvatarView.as_view(), name="user-profile-avatar"),
    path("account/", UserAccountView.as_view(), name="user-account"),
    path("account/suspend/", UserAccountSuspendView.as_view(), name="user-account-suspend"),
    path("account/delete/", UserAccountDeleteView.as_view(), name="user-account-delete"),
]
