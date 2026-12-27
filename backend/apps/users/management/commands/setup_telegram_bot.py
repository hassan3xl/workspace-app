import requests
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Configure Telegram Bot menu button (Mini App URL) and optional webhook."

    def add_arguments(self, parser):
        parser.add_argument(
            "--frontend-url",
            default=getattr(settings, "FRONTEND_URL", "https://workspace.mercanest.tech"),
            help="Frontend Mini App URL (default: settings.FRONTEND_URL).",
        )
        parser.add_argument(
            "--webhook-url",
            default="",
            help="Optional full HTTPS backend webhook URL (e.g. https://api.example.com/api/auth/telegram/webhook/).",
        )

    def handle(self, *args, **options):
        token = (getattr(settings, "TELEGRAM_BOT_TOKEN", None) or "").strip()
        if not token:
            raise CommandError("TELEGRAM_BOT_TOKEN is not configured.")

        frontend_url = options["frontend_url"].rstrip("/")

        menu_resp = requests.post(
            f"https://api.telegram.org/bot{token}/setChatMenuButton",
            json={
                "menu_button": {
                    "type": "web_app",
                    "text": "Open App",
                    "web_app": {"url": frontend_url},
                }
            },
            timeout=10,
        )
        if not menu_resp.ok:
            raise CommandError(f"Failed to set menu button: {menu_resp.text}")
        self.stdout.write(self.style.SUCCESS(f"Menu button set to {frontend_url}"))

        webhook_url = options["webhook_url"].strip()
        if webhook_url:
            payload = {"url": webhook_url}
            secret = (getattr(settings, "TELEGRAM_WEBHOOK_SECRET", None) or "").strip()
            if secret:
                payload["secret_token"] = secret
            wh_resp = requests.post(
                f"https://api.telegram.org/bot{token}/setWebhook",
                json=payload,
                timeout=10,
            )
            if not wh_resp.ok:
                raise CommandError(f"Failed to set webhook: {wh_resp.text}")
            self.stdout.write(self.style.SUCCESS(f"Webhook set to {webhook_url}"))
