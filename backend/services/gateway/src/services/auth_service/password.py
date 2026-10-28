"""Auth Service — Registration, login, token management, demo user, 2FA, password reset."""
import logging
import secrets
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import HTTPException, Request
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from uuid import UUID

from packages.common.src.config import get_settings
from packages.common.src.rate_limit import rate_limit_http
from packages.common.src.models import (
    User, UserSession, PasswordResetToken, UserRefreshToken,
)
from packages.common.src.auth import (
    hash_password, verify_password, hash_token, invalidate_session_cache,
)

from packages.common.src.email_branding import apply_email_brand
from packages.common.src.redis_client import redis_client
from packages.common.src.user_credentials import (
    redis_cap,
)

logger = logging.getLogger("auth_service")

DEMO_SHARED_EMAIL = "demo@swisscresta.com"
DEMO_STARTING_BALANCE = Decimal("10000")

_rate_buckets: dict[str, list[float]] = {}


# ─── Exceptions ───────────────────────────────────────────────────────────

from ._helpers import AuthServiceError, _email_key, assert_same_origin_or_tenant, revoke_user_credentials


async def forgot_password(email: str, request: Request, db: AsyncSession) -> dict:
    await assert_same_origin_or_tenant(request, db)
    rate_limit_http(request, "forgot-password", 5, 600.0)
    msg = {"message": "If an account exists for this email, you will receive password reset instructions shortly."}
    email_lower = (email or "").strip().lower()
    # D1: per-EMAIL cap independent of IP (IP rotation can't flood one inbox
    # or churn one account's codes). Fails open: it only throttles mail; the
    # attempt budget that guards the code itself is enforced on reset.
    try:
        await redis_cap(f"pwforgot_email:{_email_key(email_lower)}", 5, 3600, fail_closed=False, client=redis_client,
                        detail="Too many reset requests for this email. Try again later.")
    except HTTPException as e:
        raise AuthServiceError(str(e.detail), e.status_code)
    result = await db.execute(select(User).where(func.lower(User.email) == email_lower))
    user = result.scalar_one_or_none()
    if not user or user.status in ("banned", "blocked", "suspended"):
        return msg

    # 6-digit numeric code — the user types it into the app's reset-password
    # screen. reset_password() verifies hash_token(code), so the same backend
    # path handles it; no magic link needed.
    # SECURITY: invalidate any prior unused reset codes for this user, so only
    # ONE code is ever valid at a time. Previously every forgot-password request
    # added another live code, and none were bound/capped — requesting resets
    # repeatedly widened the brute-force surface across accounts.
    await db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used.is_(False))
        .values(used=True)
    )
    raw = f"{secrets.randbelow(10**6):06d}"
    token_hash = hash_token(raw)
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=15)
    db.add(PasswordResetToken(user_id=user.id, token_hash=token_hash, expires_at=expires_at, used=False))
    await db.commit()

    settings = get_settings()

    from packages.common.src.smtp_mail import (
        fire_and_forget, send_password_reset_email, smtp_configured,
    )
    if smtp_configured():
        await apply_email_brand(db, user)
        # D5 enumeration: send in the background so the response time is the
        # same whether or not the account exists.
        fire_and_forget(send_password_reset_email(user.email, raw))
        logger.info("Password reset code queued for user=%s", user.id)
    elif settings.ENVIRONMENT == "development":
        logger.warning("Password reset code (dev, SMTP not configured): %s", raw)
    else:
        logger.warning("SMTP not configured — no email sent for %s", user.email)

    return msg


async def reset_password(
    token: str, new_password: str, request: Request, db: AsyncSession,
    email: str | None = None,
) -> dict:
    await assert_same_origin_or_tenant(request, db)
    rate_limit_http(request, "reset-password", 20, 600.0)
    token_hash = hash_token(token.strip())
    now = datetime.now(timezone.utc)

    # D1 / C-AUTH-1: the code is ALWAYS bound to one user, looked up by
    # lower(email). The per-email attempt budget is charged BEFORE the lookup
    # (so unknown and known emails cost the same and the budget can't be
    # probed), is independent of IP, and FAILS CLOSED when Redis is down.
    email_lower = (email or "").strip().lower()
    if not email_lower:
        raise AuthServiceError("Invalid or expired reset code")
    try:
        await redis_cap(f"pwreset_attempts_email:{_email_key(email_lower)}", 10, 900,
                        fail_closed=True, client=redis_client,
                        detail="Too many reset attempts. Please try again later.")
    except HTTPException as e:
        raise AuthServiceError(str(e.detail), e.status_code)
    user = (await db.execute(
        select(User).where(func.lower(User.email) == email_lower)
    )).scalar_one_or_none()
    if user is None:
        # Unknown email: never touch the token table.
        raise AuthServiceError("Invalid or expired reset code")

    q = select(PasswordResetToken).where(
        PasswordResetToken.user_id == user.id,
        PasswordResetToken.token_hash == token_hash,
        PasswordResetToken.used.is_(False),
        PasswordResetToken.expires_at > now,
    )
    row = (await db.execute(q)).scalar_one_or_none()
    if not row:
        raise AuthServiceError("Invalid or expired reset code")

    # Per-token attempt cap (5).
    try:
        tkey = f"pwreset_attempts_token:{row.id}"
        tn = await redis_client.incr(tkey)
        if tn == 1:
            await redis_client.expire(tkey, 900)
        if tn > 5:
            row.used = True
            await db.commit()
            raise AuthServiceError("Too many attempts on this code. Request a new one.")
    except AuthServiceError:
        raise
    except Exception:
        pass

    resolved = user
    resolved.password_hash = hash_password(new_password)
    row.used = True

    # C-AUTH-1: a successful reset revokes every existing session, refresh
    # token AND algo API key for the user, so a prior attacker's foothold dies.
    revoked_sids = await revoke_user_credentials(db, resolved.id)
    await db.commit()
    for _sid in revoked_sids:
        await invalidate_session_cache(_sid)
    return {"message": "Password has been reset. You can sign in now."}


async def change_password(
    user_id: UUID, old_password: str, new_password: str, db: AsyncSession, keep_sid=None,
) -> dict:
    # D5: per-user attempt cap (independent of IP) — a hijacked session must
    # not be able to brute-force the current password through this endpoint.
    try:
        await redis_cap(f"pwchange_attempts:{user_id}", 5, 900, fail_closed=False,
                        client=redis_client,
                        detail="Too many password change attempts. Try again later.")
    except HTTPException as e:
        raise AuthServiceError(str(e.detail), e.status_code)
    # D5: the same strength policy as register / reset (the request model of
    # /auth/password/change predates the policy).
    from packages.common.src.password_policy import validate_password_strength
    try:
        validate_password_strength(new_password or "")
    except ValueError as e:
        raise AuthServiceError(str(e), 400)
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user is None:
        raise AuthServiceError("Not authenticated", 401)
    if not user.password_hash:
        raise AuthServiceError("No password is set on this account.", 400)
    if not verify_password(old_password, user.password_hash):
        raise AuthServiceError("Current password is incorrect")
    if old_password == new_password:
        raise AuthServiceError("New password must be different")
    user.password_hash = hash_password(new_password)
    # Changing the password is what a user does when they suspect compromise —
    # so sign out every OTHER device and revoke refresh tokens + algo keys.
    # (Previously only the forgot-password reset did this; a normal change left
    # an attacker's session fully alive.) The caller's own session is kept.
    revoked_sids = await revoke_user_credentials(db, user.id, keep_sid=keep_sid)
    await db.commit()
    for _sid in revoked_sids:
        await invalidate_session_cache(_sid)
    return {"message": "Password changed successfully. Other devices have been signed out."}


async def rotate_credentials_after_email_change(
    user_id: UUID, request: Request, db: AsyncSession, *, keep_sid=None,
) -> tuple[str, datetime, list]:
    """D5: an email change is an identity change. Revoke every refresh token
    and every OTHER session (the caller's own session survives), then mint a
    fresh refresh token for the caller. Returns (raw_refresh, expires_at,
    revoked_sids); the caller commits, busts the session cache for
    revoked_sids and attaches the refresh token (cookie / JSON). Algo keys are left
    alone: they are bound to the account, not the login identity."""
    st = get_settings()
    await db.execute(
        update(UserRefreshToken)
        .where(UserRefreshToken.user_id == user_id, UserRefreshToken.revoked.is_(False))
        .values(revoked=True)
    )
    q = select(UserSession.id).where(
        UserSession.user_id == user_id, UserSession.is_active.is_(True),
    )
    if keep_sid:
        try:
            q = q.where(UserSession.id != UUID(str(keep_sid)))
        except (ValueError, TypeError):
            pass
    sids = list((await db.execute(q)).scalars().all())
    if sids:
        await db.execute(
            update(UserSession).where(UserSession.id.in_(sids)).values(is_active=False)
        )
    raw_refresh = secrets.token_urlsafe(48)
    ref_exp = datetime.now(timezone.utc) + timedelta(days=st.JWT_REFRESH_EXPIRY_DAYS)
    db.add(UserRefreshToken(
        user_id=user_id, token_hash=hash_token(raw_refresh),
        expires_at=ref_exp, revoked=False,
    ))
    return raw_refresh, ref_exp, sids

