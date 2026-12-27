from rest_framework import serializers
from apps.users.models import User
from apps.workspace.models import Workspace, WorkspaceMember, WorkspaceInvitation, WorkspaceChannel
from api.serializers.user_serializers import UserSerializer
from django.contrib.auth import get_user_model
from django.utils import timezone
from datetime import timedelta

from apps.notifications.notification_services import NotificationService

User = get_user_model()



class UploadWorkspaceLogoSerializer(serializers.ModelSerializer):
    logo = serializers.ImageField(required=True)

    class Meta:
        model = Workspace
        fields = ['logo']

    def update(self, instance, validated_data):
        instance.logo = validated_data.get('logo', instance.logo)
        instance.save()
        return instance

    def validate_logo(self, value):
        if value.size > 2 * 1024 * 1024:
            raise serializers.ValidationError("Logo must be under 2MB.")
        return value


class WorkspaceDashboardSerializer(serializers.Serializer):
    projects = serializers.IntegerField()
    tasks = serializers.IntegerField()
    completed_tasks = serializers.IntegerField()
    members = serializers.IntegerField()


class WorkspaceMemberSerializer(serializers.ModelSerializer):
    user = UserSerializer(read_only=True)

    class Meta:
        model = WorkspaceMember
        fields = ['id', 'user', 'role', 'joined_at']


class WorkspaceSerializer(serializers.ModelSerializer):
    owner = UserSerializer(read_only=True)
    members = WorkspaceMemberSerializer(many=True, read_only=True)
    logo = serializers.SerializerMethodField()
    is_owner = serializers.SerializerMethodField()
    user_role = serializers.SerializerMethodField()

    class Meta:
        model = Workspace
        fields = [
            'id',
            'name',
            'description',
            'owner',
            "logo",
            'created_at',
            'is_owner',
            'user_role',
            'members',
        ]
        read_only_fields = ['id', 'owner', 'created_at']

    
    def get_is_owner(self, obj):
        request = self.context.get('request')
        if request and request.user.is_authenticated:
            return obj.owner_id == request.user.id
        return False

    def get_user_role(self, obj):
        request = self.context.get('request')
        if request and request.user.is_authenticated:
            membership = WorkspaceMember.objects.filter(
                workspace=obj,
                user=request.user
            ).first()
            return membership.role if membership else None
        return None

    def get_logo(self, obj):
        if obj.logo:
            return obj.logo.url
        return None


class CreateWorkspaceSerializer(serializers.ModelSerializer):
    class Meta:
        model = Workspace
        fields = ['id', 'name', 'description']
        read_only_fields = ['id']


class WorkspaceInvitationSerializer(serializers.ModelSerializer):
    invited_user = UserSerializer(read_only=True)
    invited_by = UserSerializer(read_only=True)
    workspace = WorkspaceSerializer(read_only=True)

    class Meta:
        model = WorkspaceInvitation
        fields = [
            'id',
            'workspace',
            'invited_user',
            'invited_by',
            'role',
            'expires_at',
            'created_at',
        ]
        read_only_fields = ['id', 'workspace']


class CreateWorkspaceInvitationSerializer(serializers.ModelSerializer):
    email = serializers.EmailField(write_only=True, required=False, allow_blank=True)
    identifier = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = WorkspaceInvitation
        fields = [
            'id',
            'email',
            'identifier',
            'role',
            'expires_at',
            'created_at'
        ]
        read_only_fields = ['id', 'created_at']

    def validate(self, attrs):
        raw_identifier = (attrs.get('identifier') or attrs.get('email') or '').strip()
        workspace = self.context['workspace']

        if not raw_identifier:
            raise serializers.ValidationError({
                "identifier": "Please enter an email, @username, or Telegram ID."
            })

        invited_user = None
        if "@" in raw_identifier and not raw_identifier.startswith("@"):
            invited_user = User.objects.filter(email__iexact=raw_identifier).first()
        elif raw_identifier.lower().startswith("tg:"):
            tg_part = raw_identifier[3:].strip()
            if tg_part.isdigit():
                invited_user = User.objects.filter(telegram_id=int(tg_part)).first()
        elif raw_identifier.isdigit():
            invited_user = User.objects.filter(telegram_id=int(raw_identifier)).first()
        else:
            clean_handle = raw_identifier.lstrip("@")
            invited_user = (
                User.objects.filter(profile__username__iexact=clean_handle).first()
                or User.objects.filter(telegram_username__iexact=clean_handle).first()
            )

        if not invited_user:
            raise serializers.ValidationError({
                "email": "No user found matching that email, username, or Telegram ID."
            })

        if self.context['request'].user == invited_user:
            raise serializers.ValidationError({"email": "You cannot invite yourself."})

        if WorkspaceMember.objects.filter(workspace=workspace, user=invited_user).exists():
            raise serializers.ValidationError({"email": "User is already a member of this workspace."})

        if WorkspaceInvitation.objects.filter(workspace=workspace, invited_user=invited_user).exists():
            raise serializers.ValidationError({"email": "This user already has a pending invitation."})

        attrs['invited_user'] = invited_user
        return attrs

    def create(self, validated_data):
        validated_data.pop('email', None)
        validated_data.pop('identifier', None)
        invited_user = validated_data.pop('invited_user')

        if not validated_data.get('expires_at'):
            validated_data['expires_at'] = timezone.now() + timedelta(days=7)

        NotificationService.send_notification(
            actor=self.context['request'].user,
            recipient=invited_user,
            title="Workspace Invitation",
            message=f"You have been invited to join workspace '{self.context['workspace'].name}'.",
            target_obj=self.context['workspace'],
        )

        return WorkspaceInvitation.objects.create(
            invited_user=invited_user,
            **validated_data
        )

