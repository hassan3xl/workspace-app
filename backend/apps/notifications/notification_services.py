import logging
import os
import threading
import requests
from django.conf import settings
from django.contrib.contenttypes.models import ContentType
from .models import Notification

logger = logging.getLogger(__name__)


def _get_notification_api_key() -> str:
    return (
        getattr(settings, "MERCANEST_NOTIFICATION_API_KEY", None)
        or os.getenv("MERCANEST_NOTIFICATION_API_KEY")
        or os.getenv("QSTACK_NOTIFICATION_API_KEY")
        or ""
    ).strip()


def _get_notification_server_url() -> str:
    return (
        getattr(settings, "QSTACK_NOTIFICATION_SERVER_URL", None)
        or os.getenv("QSTACK_NOTIFICATION_SERVER_URL")
        or "https://notification.mercanest.com.ng/api/v1/notifications/notify"
    ).strip()


class NotificationService:

    @staticmethod
    def _post_push_request(title, body, payload, channel=None):
        api_key = _get_notification_api_key()
        if not api_key:
            logger.debug("Skipping external push: notification API key not configured.")
            return {"skipped": True}
        try:
            json_data = {
                "channel": channel or "default",
                "title": title,
                "body": body,
                "payload": payload or {},
            }

            response = requests.post(
                _get_notification_server_url(),
                headers={
                    "X-API-Key": api_key,
                    "Content-Type": "application/json",
                },
                json=json_data,
                timeout=10,
            )
            response.raise_for_status()
            logger.info("Successfully pushed external notification.")
            return response.json()
        except Exception as e:
            logger.error(f"Failed to send external push: {e}")
            return {"error": str(e)}

    @staticmethod
    def _post_telegram_message(telegram_id: int, title: str, body: str):
        bot_token = (getattr(settings, "TELEGRAM_BOT_TOKEN", None) or "").strip()
        if not bot_token or not telegram_id:
            return
        frontend_url = getattr(
            settings, "FRONTEND_URL", "https://workspace.mercanest.tech"
        ).rstrip("/")
        text = f"*{title}*\n{body}" if title else body
        payload = {
            "chat_id": telegram_id,
            "text": text,
            "parse_mode": "Markdown",
            "reply_markup": {
                "inline_keyboard": [
                    [
                        {
                            "text": "Open Workspace",
                            "web_app": {"url": frontend_url},
                        }
                    ]
                ]
            },
        }
        try:
            requests.post(
                f"https://api.telegram.org/bot{bot_token}/sendMessage",
                json=payload,
                timeout=8,
            )
        except Exception as exc:
            logger.warning(f"Failed to deliver Telegram notification to {telegram_id}: {exc}")

    @staticmethod
    def send_external_push(title="System Alert", body="Your invoice has been processed.", payload=None, channel=None):
        thread = threading.Thread(
            target=NotificationService._post_push_request,
            args=(title, body, payload, channel),
            daemon=True,
        )
        thread.start()

    @staticmethod
    def send_telegram_push(recipient, title: str, body: str):
        telegram_id = getattr(recipient, "telegram_id", None)
        if not telegram_id:
            return
        bot_token = (getattr(settings, "TELEGRAM_BOT_TOKEN", None) or "").strip()
        if not bot_token:
            return
        thread = threading.Thread(
            target=NotificationService._post_telegram_message,
            args=(telegram_id, title, body),
            daemon=True,
        )
        thread.start()

    @staticmethod
    def _recipient_identifier(user) -> str:
        if user.email:
            return user.email
        if getattr(user, "telegram_id", None):
            return f"tg:{user.telegram_id}"
        return str(user)

    @staticmethod
    def send_notification(recipient, actor, title, message, target_obj, category='system_alert', type='info'):
        if recipient == actor:
            return None

        notification = Notification.objects.create(
            recipient=recipient,
            actor=actor,
            title=title,
            message=message,
            target=target_obj,
            category=category,
            type=type,
        )

        NotificationService.send_external_push(
            title=title,
            body=message,
            payload={
                "notification_id": str(notification.id),
                "category": category,
                "type": type,
                "recipient": NotificationService._recipient_identifier(recipient),
                "actor": NotificationService._recipient_identifier(actor) if actor else "System",
            },
        )
        NotificationService.send_telegram_push(recipient, title, message)
        return notification

    @staticmethod
    def send_bulk_notification(recipients, actor, title, message, target_obj, category='system_alert'):
        valid_recipients = [u for u in recipients if u != actor]
        if not valid_recipients:
            return []

        content_type = ContentType.objects.get_for_model(target_obj) if target_obj else None
        object_id = target_obj.id if target_obj else None

        notifications = [
            Notification(
                recipient=user,
                actor=actor,
                title=title,
                message=message,
                content_type=content_type,
                object_id=object_id,
                category=category,
            )
            for user in valid_recipients
        ]

        created_notifications = Notification.objects.bulk_create(notifications)

        for notification in created_notifications:
            NotificationService.send_external_push(
                title=title,
                body=message,
                payload={
                    "notification_id": str(notification.id),
                    "category": category,
                    "recipient": NotificationService._recipient_identifier(notification.recipient),
                    "actor": NotificationService._recipient_identifier(actor) if actor else "System",
                },
            )
            NotificationService.send_telegram_push(notification.recipient, title, message)

        return created_notifications
