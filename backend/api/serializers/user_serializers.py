# serializers.py
from rest_framework import serializers
from allauth.socialaccount.models import SocialAccount
from apps.users.models.user import User
from django.utils import timezone
import uuid


class UserSerializer(serializers.ModelSerializer):
    avatar = serializers.SerializerMethodField()
    username = serializers.CharField(source='profile.username', read_only=True)
    first_name = serializers.CharField(source='profile.first_name', read_only=True)
    last_name = serializers.CharField(source='profile.last_name', read_only=True)
    full_name = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            'id',
            'email',
            'telegram_id',
            'telegram_username',
            'username',
            'first_name',
            'last_name',
            'full_name',
            'avatar',
        ]
        read_only_fields = ['id', 'telegram_id', 'telegram_username']

    def get_avatar(self, obj):
        if hasattr(obj, 'profile') and obj.profile.avatar:
            return obj.profile.avatar.url
        return None

    def get_full_name(self, obj):
        if hasattr(obj, 'profile'):
            fn = (obj.profile.first_name or "").strip()
            ln = (obj.profile.last_name or "").strip()
            name = f"{fn} {ln}".strip()
            return name if name else None
        return None


class SelfUserSerializer(UserSerializer):
    """Extended serializer for the currently authenticated user (avoids N+1 on member lists)."""
    has_password = serializers.SerializerMethodField()
    google_connected = serializers.SerializerMethodField()

    class Meta(UserSerializer.Meta):
        fields = UserSerializer.Meta.fields + ['has_password', 'google_connected']
        read_only_fields = UserSerializer.Meta.read_only_fields + ['has_password', 'google_connected']

    def get_has_password(self, obj):
        return obj.has_usable_password()

    def get_google_connected(self, obj):
        return SocialAccount.objects.filter(user=obj, provider='google').exists()


class AccountUserSerializer(serializers.ModelSerializer):
    has_password = serializers.SerializerMethodField()
    google_connected = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            'id',
            'email',
            'telegram_id',
            'telegram_username',
            'has_password',
            'google_connected',
        ]
        read_only_fields = ['id', 'email', 'telegram_id', 'telegram_username', 'has_password', 'google_connected']

    def get_has_password(self, obj):
        return obj.has_usable_password()

    def get_google_connected(self, obj):
        return SocialAccount.objects.filter(user=obj, provider='google').exists()
    