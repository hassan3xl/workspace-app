from .base import *
import os
import dj_database_url


SECRET_KEY = os.environ["SECRET_KEY"]

from ..config import (
    ALLOWED_ORIGINS,
    CORS_ALLOWED_ORIGINS as CONFIG_CORS_ALLOWED_ORIGINS,
    ALLOWED_HOSTS,
    PRODUCTION_DB,
    DEBUG,
    FRONTEND_URL,
)

DEFAULT_PROD_ORIGINS = [
    FRONTEND_URL,
    "https://workspace.mercanest.tech",
    "https://web.telegram.org",
]

CORS_ALLOW_ALL_ORIGINS = False
CORS_ALLOWED_ORIGINS = list(
    dict.fromkeys(
        [
            o.strip()
            for o in (CONFIG_CORS_ALLOWED_ORIGINS or [])
            if o and o.strip() != "*"
        ]
        + DEFAULT_PROD_ORIGINS
    )
)
CSRF_TRUSTED_ORIGINS = list(
    dict.fromkeys(
        [
            o.strip()
            for o in (ALLOWED_ORIGINS or [])
            if o and o.strip().startswith(("http://", "https://"))
        ]
        + DEFAULT_PROD_ORIGINS
    )
)
ALLOWED_HOSTS = [h.strip() for h in ALLOWED_HOSTS if h.strip()] if ALLOWED_HOSTS else ["*"]
DEBUG = str(DEBUG).lower() in ("true", "1", "yes") if DEBUG is not None else False

CORS_ALLOW_CREDENTIALS = True

CORS_ALLOW_HEADERS = [
    'accept',
    'accept-encoding',
    'authorization',
    'content-type',
    'dnt',
    'origin',
    'user-agent',
    'x-csrftoken',
    'x-requested-with',
    'x-workspace-id',
    'x-telegram-init-data',
]

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
USE_X_FORWARDED_HOST = True
SECURE_CONTENT_TYPE_NOSNIFF = True
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True

DATABASES = {
    "default": dj_database_url.config(
        default=os.environ.get("PRODUCTION_DB"),
        conn_max_age=600,
        ssl_require=True,
    )
}


# Free-tier friendly cache
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
    }
}

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'verbose': {
            'format': '{levelname} {asctime} {module} {process:d} {thread:d} {message}',
            'style': '{',
        },
    },
    'handlers': {
        'console': {
            'class': 'logging.StreamHandler',
            'formatter': 'verbose',
        },
    },
    'root': {
        'handlers': ['console'],
        'level': 'INFO',
    },
    'loggers': {
        'django': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': False,
        },
        'django.request': {
            'handlers': ['console'],
            'level': 'WARNING',
            'propagate': False,
        },
        'django.db.backends': {
            'handlers': ['console'],
            'level': 'WARNING',  # set to DEBUG to see every SQL query
            'propagate': False,
        },
    },
}


MIDDLEWARE.insert(1, "whitenoise.middleware.WhiteNoiseMiddleware")


