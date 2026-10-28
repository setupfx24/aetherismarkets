"""Auth Service — Registration, login, token management, demo user, 2FA, password reset."""
import logging
import secrets
from datetime import datetime, timezone
from decimal import Decimal

import pyotp
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from uuid import UUID

from packages.common.src.models import (
    User,
)
from packages.common.src.auth import (
    hash_password, verify_password,
)

from packages.common.src.redis_client import redis_client
from packages.common.src.user_credentials import (
    verify_totp_once,
)

logger = logging.getLogger("auth_service")

DEMO_SHARED_EMAIL = "demo@swisscresta.com"
DEMO_STARTING_BALANCE = Decimal("10000")

_rate_buckets: dict[str, list[float]] = {}


# ─── Exceptions ───────────────────────────────────────────────────────────

from ._helpers import AuthServiceError


async def setup_2fa(user_id: UUID, db: AsyncSession) -> dict:
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user is None:
        raise AuthServiceError("Not authenticated", 401)
    # Never overwrite a LIVE 2FA secret. Previously this replaced the secret even
    # when 2FA was already enabled, with no re-auth — so anyone holding a session
    # (stolen token, impersonation) could call setup → verify with THEIR
    # authenticator and take over the account's 2FA, while the real owner's app
    # silently stopped working. Re-enrolment must go through a verified disable.
    if user.two_factor_enabled:
        raise AuthServiceError("Two-factor authentication is already enabled", 409)
    secret = pyotp.random_base32()
    totp = pyotp.TOTP(secret)
    provisioning_uri = totp.provisioning_uri(name=user.email, issuer_name="SwissCresta")
    user.two_factor_secret = secret
    await db.commit()
    # `otp_uri` is what the trader profile UI reads; `qr_uri` kept for older clients.
    return {"secret": secret, "qr_uri": provisioning_uri, "otp_uri": provisioning_uri}


async def verify_2fa(user_id: UUID, code: str, db: AsyncSession) -> dict:
    """Confirms the freshly-set TOTP secret with a real code, then mints
    eight one-time backup codes — bcrypt-hashed in the DB, returned in
    plaintext exactly once. The user's instructions tell them to print
    or save these somewhere offline; lose the phone, use a code, sign
    in. Without this path the only fallback is a support ticket which
    is the social-engineering attack surface (audit H2)."""
    from packages.common.src.models import TwoFactorBackupCode
    from sqlalchemy import delete as sql_delete

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user is None or not user.two_factor_secret:
        raise AuthServiceError("2FA not set up")
    if not await verify_totp_once(user_id, user.two_factor_secret, code, client=redis_client):
        raise AuthServiceError("Invalid code", 401)
    user.two_factor_enabled = True

    # Burn any old backup codes from a previous setup attempt before
    # issuing a fresh batch — otherwise stale codes from a previous
    # secret could still authenticate against this user.
    await db.execute(
        sql_delete(TwoFactorBackupCode).where(TwoFactorBackupCode.user_id == user_id)
    )
    plaintext_codes = []
    for _ in range(8):
        # 10 hex chars (40 bits of entropy) — formatted as XXXXX-XXXXX
        # for readability when transcribing.
        raw = secrets.token_hex(5).upper()
        formatted = f"{raw[:5]}-{raw[5:]}"
        plaintext_codes.append(formatted)
        db.add(TwoFactorBackupCode(
            user_id=user_id,
            code_hash=hash_password(formatted),
        ))
    await db.commit()
    return {
        "message": "2FA enabled successfully",
        "backup_codes": plaintext_codes,
        "backup_code_warning": (
            "Save these one-time recovery codes somewhere safe. Each "
            "code works exactly once if you lose access to your "
            "authenticator app. We will never show them again."
        ),
    }


async def consume_2fa_backup_code(user_id: UUID, code: str, db: AsyncSession) -> bool:
    """Try every active backup code; bcrypt-verify against `code`. On
    match, mark that code used (single-use) and return True. Constant-
    time-ish: we always loop the full set even on early hit so timing
    can't reveal how many codes the user has remaining."""
    from packages.common.src.models import TwoFactorBackupCode

    rows_q = await db.execute(
        select(TwoFactorBackupCode).where(
            TwoFactorBackupCode.user_id == user_id,
            TwoFactorBackupCode.used_at.is_(None),
        )
    )
    rows = rows_q.scalars().all()
    candidate = (code or "").strip().upper()
    if not candidate:
        return False
    matched: TwoFactorBackupCode | None = None
    for row in rows:
        if verify_password(candidate, row.code_hash):
            matched = row  # don't break — keep timing roughly constant
    if matched is None:
        return False
    matched.used_at = datetime.now(timezone.utc)
    await db.commit()
    return True


async def regenerate_2fa_backup_codes(user_id: UUID, code: str, db: AsyncSession) -> dict:
    """User-initiated rotation. Burns all existing codes and issues a
    fresh batch — used when the printed sheet is suspected lost.

    Requires a CURRENT authenticator code: backup codes bypass 2FA at login,
    so minting them must prove possession of the second factor — a session
    alone (stolen token / impersonation) must not be able to harvest them."""
    from packages.common.src.models import TwoFactorBackupCode
    from sqlalchemy import delete as sql_delete

    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if not user or not user.two_factor_enabled:
        raise AuthServiceError("2FA is not enabled")
    if not user.two_factor_secret or not await verify_totp_once(
        user_id, user.two_factor_secret, (code or "").strip(), client=redis_client,
    ):
        raise AuthServiceError("Invalid authenticator code", 401)

    await db.execute(
        sql_delete(TwoFactorBackupCode).where(TwoFactorBackupCode.user_id == user_id)
    )
    plaintext_codes = []
    for _ in range(8):
        raw = secrets.token_hex(5).upper()
        formatted = f"{raw[:5]}-{raw[5:]}"
        plaintext_codes.append(formatted)
        db.add(TwoFactorBackupCode(
            user_id=user_id, code_hash=hash_password(formatted),
        ))
    await db.commit()
    return {"backup_codes": plaintext_codes}

