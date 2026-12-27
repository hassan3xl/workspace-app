# models.py
from django.db import models
from django.utils import timezone
import secrets

MAX_OTP_ATTEMPTS = 5


class _BaseOTPRequest(models.Model):
    otp_code = models.CharField(max_length=6)
    created_at = models.DateTimeField(default=timezone.now)
    is_verified = models.BooleanField(default=False)
    attempts = models.PositiveSmallIntegerField(default=0)

    class Meta:
        abstract = True

    def is_valid(self):
        if self.attempts >= MAX_OTP_ATTEMPTS:
            return False
        now = timezone.now()
        return (now - self.created_at).total_seconds() < 600

    def check_and_consume_attempt(self, candidate_code: str) -> bool:
        """
        Validates candidate_code against this OTP record.
        Increments attempts on mismatch and deletes record if MAX_OTP_ATTEMPTS is reached.
        """
        if not self.is_valid():
            return False
        if secrets.compare_digest(str(self.otp_code), str(candidate_code)):
            return True
        self.attempts += 1
        if self.attempts >= MAX_OTP_ATTEMPTS:
            self.delete()
        else:
            self.save(update_fields=["attempts"])
        return False

    @staticmethod
    def generate_code():
        return f"{secrets.randbelow(1000000):06d}"


class OTPRequest(_BaseOTPRequest):
    email = models.EmailField()


class TelegramOTPRequest(_BaseOTPRequest):
    telegram_id = models.BigIntegerField(unique=True)
