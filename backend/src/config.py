"""
Environment configuration module for Django settings.
Handles loading and parsing environment variables with proper defaults.
"""
# pyrefly: ignore [missing-import]
from dotenv import load_dotenv
import os
from pathlib import Path

# 1. Resolve .env file location
# This finds the .env in the backend directory regardless of where you run the project from.
BASE_DIR = Path(__file__).resolve().parent.parent
env_path = BASE_DIR / '.env'

# 2. Load environment variables
load_dotenv(dotenv_path=env_path)

DJANGO_ENV = os.getenv("DJANGO_ENV", "development").lower()
DJANGO_SETTINGS_MODULE = os.getenv("DJANGO_SETTINGS_MODULE")

# 4. Database 
LOCAL_DB = os.getenv("LOCAL_DB")
SQLITE_DB = os.getenv("SQLITE_DB")
DOCKER_DB = os.getenv("DOCKER_DB")
PRODUCTION_DB = os.getenv("PRODUCTION_DB")

# 5. Core Application Settings
SECRET_KEY = os.getenv("SECRET_KEY", "change-this-secret-in-production")
ALGORITHM = os.getenv("ALGORITHM", "HS256")
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "1440"))

# 6. Third Party Integrations
CLOUDINARY_CLOUD_NAME = os.getenv("CLOUDINARY_CLOUD_NAME")
CLOUDINARY_API_KEY = os.getenv("CLOUDINARY_API_KEY")
CLOUDINARY_API_SECRET = os.getenv("CLOUDINARY_API_SECRET")

RESEND_API_KEY = os.getenv("RESEND_API_KEY")
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN")
TELEGRAM_BOT_USERNAME = os.getenv("TELEGRAM_BOT_USERNAME", "")
TELEGRAM_WEBHOOK_SECRET = os.getenv("TELEGRAM_WEBHOOK_SECRET", "")
FRONTEND_URL = os.getenv("FRONTEND_URL", "https://workspace.mercanest.tech").rstrip("/")
GOOGLE_CALLBACK_URL = os.getenv("GOOGLE_CALLBACK_URL", FRONTEND_URL)
MERCANEST_NOTIFICATION_API_KEY = (
    os.getenv("MERCANEST_NOTIFICATION_API_KEY")
    or os.getenv("QSTACK_NOTIFICATION_API_KEY")
)
QSTACK_NOTIFICATION_SERVER_URL = os.getenv(
    "QSTACK_NOTIFICATION_SERVER_URL",
    "https://notification.mercanest.com.ng/api/v1/notifications/notify",
)

# Load and parse ALLOWED_ORIGINS
DEBUG = os.getenv("DEBUG")
CORS_ALLOW_CREDENTIALS = os.getenv("CORS_ALLOW_CREDENTIALS")

ALLOWED_ORIGINS = (os.getenv("ALLOWED_ORIGINS") or "*").split(",")
ALLOWED_HOSTS = (os.getenv("ALLOWED_HOSTS") or "*").split(",")
CORS_ALLOWED_ORIGINS = (os.getenv("CORS_ALLOWED_ORIGINS") or "*").split(",")
CORS_ALLOW_HEADERS = (os.getenv("CORS_ALLOW_HEADERS") or "*").split(",")
