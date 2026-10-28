"""Auth Service — Registration, login, token management, demo user, 2FA, password reset."""
import logging
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import Request
from fastapi.responses import JSONResponse
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from uuid import UUID

from packages.common.src.config import get_settings
from packages.common.src.rate_limit import client_ip_for_inet, rate_limit_http
from packages.common.src.models import (
    User, UserSession, UserRefreshToken, UserAuditLog,
)
from packages.common.src.auth import (
    verify_password, hash_token, decode_token, invalidate_session_cache,
)

from packages.common.src.redis_client import redis_client
from packages.common.src.user_credentials import (
    dummy_password_check, redis_cap,
)

logger = logging.getLogger("auth_service")

DEMO_SHARED_EMAIL = "demo@swisscresta.com"
DEMO_STARTING_BALANCE = Decimal("10000")

_rate_buckets: dict[str, list[float]] = {}


# ─── Exceptions ───────────────────────────────────────────────────────────

from ._helpers import AuthServiceError, _email_key, _enforce_2fa, _is_impersonation_handoff, assert_same_origin_or_tenant, clear_auth_cookies, issue_auth_json_response


async def login_user(
    email: str,
    password: str,
    totp_code: str | None,
    request: Request,
    db: AsyncSession,
) -> JSONResponse:
    await assert_same_origin_or_tenant(request, db)
    # M2 (pentest 2026-10-18): the old per-IP budget was 40 attempts / 60 s
    # — 57 600 attempts/day/IP, feasible credential stuffing with a password
    # dictionary. Tightened to 10 / 60 s per IP AND a per-email lockout at
    # 10 failed attempts per 15 min so a stuffing bot behind proxies that
    # evades the IP limit still can't grind through one account.
    rate_limit_http(request, "login", 10, 60.0)
    email_lower = email.lower()
    await redis_cap(
        f"login_attempts_email:{_email_key(email_lower)}",
        10, 900, fail_closed=False, client=redis_client,
    )
    # Case-insensitive email lookup so users who registered with mixed case can still
    # sign in. The unique index on lower(email) (migration 0018) enforces uniqueness.
    result = await db.execute(select(User).where(func.lower(User.email) == email_lower))
    user = result.scalar_one_or_none()

    # OAuth-only accounts (Google sign-in) have no password_hash. Reject the password
    # attempt with a clear message rather than silently calling bcrypt on None.
    if user and not user.password_hash:
        raise AuthServiceError(
            "This account uses Google sign-in. Click 'Continue with Google' instead.",
            400,
        )

    if not user:
        # D5 enumeration: spend the same bcrypt work as a real check so an
        # unknown email is not distinguishable by response time.
        dummy_password_check(password)
        raise AuthServiceError("Invalid credentials", 401)
    if not verify_password(password, user.password_hash):
        raise AuthServiceError("Invalid credentials", 401)

    # Soft-deleted (migration 0083): treated as "no such account" so
    # enumeration oracles don't tell an attacker "this email was deleted".
    if user.deleted_at is not None:
        raise AuthServiceError("Invalid credentials", 401)
    if user.status == "banned":
        raise AuthServiceError("Account has been banned", 403)
    if user.status in ("blocked", "suspended"):
        raise AuthServiceError("Account has been blocked", 403)

    # Staff accounts must log in via the admin portal — never the trader
    # frontend. Done AFTER the password check so we don't reveal which
    # emails belong to admins (no enumeration via differing error
    # responses); done BEFORE 2FA + token issuance so staff credentials
    # never mint a trader session, even if the staff user accidentally
    # submitted them to the wrong form.
    STAFF_ROLES = ("admin", "super_admin", "employee", "manager", "support", "broker")
    if user.role in STAFF_ROLES:
        raise AuthServiceError(
            "Staff accounts must sign in via the admin portal.", 403
        )

    # White-label tenant isolation (stock4x port): a login arriving on a
    # broker's custom domain only admits that broker's own users. Fails
    # OPEN on platform / unrecognised hosts so nobody gets locked out by
    # a half-configured domain. Done after the password check so tenant
    # domains don't become an email-enumeration oracle.
    settings_wl = get_settings()
    if settings_wl.BRANDING_ENABLED:
        from packages.common.src import broker_tenancy
        wl_host = broker_tenancy.host_from_request_headers(
            request.headers.get("origin"), request.headers.get("referer")
        )
        wl_owner = await broker_tenancy.find_broker_by_domain(db, wl_host)
        if not broker_tenancy.user_belongs_to_owner(user, wl_owner):
            raise AuthServiceError(
                "This account is not registered with this broker. "
                "Please sign in on the platform you registered with.",
                403,
            )

    # Email-verification gate. A user who never verified the email they
    # signed up with cannot hold a trader session — this keeps login in
    # step with the admin list (which hides unverified accounts) and with
    # the register flow (which lets the same email be reclaimed). To get
    # back to the OTP screen they simply re-run signup with the same email;
    # register_user reclaims the unverified stub and issues a fresh code.
    # Demo accounts are exempt (they verify nothing and use a separate flow).
    if not getattr(user, "email_verified", False) and not getattr(user, "is_demo", False):
        raise AuthServiceError(
            "Please verify your email before logging in. Re-register with the "
            "same email to receive a fresh verification code.",
            403,
        )

    # Maintenance mode: only admin / super_admin / employee roles may log in.
    if user.role not in ("admin", "super_admin", "employee"):
        from packages.common.src.settings_store import get_bool_setting
        if await get_bool_setting("maintenance_mode", False):
            raise AuthServiceError(
                "Platform is under maintenance. Please try again later.", 503
            )

    await _enforce_2fa(user, totp_code, db)

    return await issue_auth_json_response(user, request, db, user_audit_action="LOGIN")


async def refresh_token(request: Request, db: AsyncSession) -> JSONResponse:
    rate_limit_http(request, "auth-refresh", 60, 60.0)
    st = get_settings()
    raw = request.cookies.get(st.REFRESH_TOKEN_COOKIE_NAME)
    if not raw or not raw.strip():
        # Cookie-less clients (mobile) send the refresh token in the JSON body.
        try:
            payload = await request.json()
            raw = str(payload.get("refresh_token") or "")
        except Exception:
            raw = ""
    if not raw or not raw.strip():
        raise AuthServiceError("Not authenticated", 401)
    th = hash_token(raw.strip())
    now = datetime.now(timezone.utc)
    q = await db.execute(
        select(UserRefreshToken).where(
            UserRefreshToken.token_hash == th,
            UserRefreshToken.revoked.is_(False),
            UserRefreshToken.expires_at > now,
        )
    )
    row = q.scalar_one_or_none()
    if not row:
        raise AuthServiceError("Invalid or expired session", 401)
    user = await db.get(User, row.user_id)
    if not user or user.status in ("banned", "blocked"):
        raise AuthServiceError("Not authenticated", 401)
    # H-AUTH-4: a session must not be renewable while the email is unverified —
    # otherwise a pre-verification session (or one issued by an older build)
    # could be refreshed indefinitely. Demo and wallet-placeholder accounts have
    # no e-mail to verify and are exempt.
    _is_wallet_placeholder = (user.email or "").lower().endswith("@wallet.swisscresta.local")
    if not getattr(user, "email_verified", False) and not getattr(user, "is_demo", False) and not _is_wallet_placeholder:
        row.revoked = True
        await db.flush()
        raise AuthServiceError("Please verify your email to continue.", 403)
    # If a staff role somehow still holds a trader refresh token (e.g.
    # issued before the login-side block was added), refuse to renew it.
    # The session will die on next refresh instead of cycling forever.
    if user.role in ("admin", "super_admin", "employee", "manager", "support"):
        row.revoked = True
        await db.flush()
        raise AuthServiceError("Not authenticated", 401)
    row.revoked = True
    await db.flush()
    return await issue_auth_json_response(user, request, db)


async def bootstrap_session(access_token: str, request: Request, db: AsyncSession) -> JSONResponse:
    """Turn an ADMIN-IMPERSONATION token into a browser session.

    Previously this accepted ANY valid access token and minted a fresh session +
    7-day refresh token — without even checking whether that token's session had
    been revoked. So a stolen ~45-minute access token became a 7-day foothold,
    and a logged-out token could be resurrected, defeating logout.

    Now it only accepts the purpose-built impersonation token (carries
    `impersonated_by`, no `sid`). Ordinary session tokens (which carry a `sid`)
    are rejected — they already HAVE a session. The resulting session is marked
    amr="impersonation" (sensitive money/security actions are refused for it)
    and gets NO refresh token, so it ends with the access token instead of
    outliving the admin's short impersonation window."""
    rate_limit_http(request, "bootstrap-session", 30, 3600.0)
    try:
        payload = decode_token(access_token.strip())
    except Exception:
        raise AuthServiceError("Invalid token", 401)
    if not _is_impersonation_handoff(payload):
        raise AuthServiceError("Invalid token", 401)
    try:
        uid = UUID(str(payload["sub"]))
    except (KeyError, ValueError, TypeError):
        raise AuthServiceError("Invalid token", 401)
    user = await db.get(User, uid)
    if not user:
        raise AuthServiceError("Invalid token", 401)
    if user.status == "banned":
        raise AuthServiceError("Account has been banned", 403)
    if user.status == "blocked":
        raise AuthServiceError("Account has been blocked", 403)
    if user.status == "suspended":
        raise AuthServiceError("Account has been blocked", 403)
    # D5: the redeemed support session is short (30 min by default), has no
    # refresh token and carries amr="impersonation" (require_full_session
    # then refuses withdrawals / credential changes).
    minutes = int(getattr(get_settings(), "IMPERSONATION_SESSION_MINUTES", 30) or 30)
    minutes = max(1, min(minutes, 60))
    return await issue_auth_json_response(
        user, request, db, amr_override="impersonation", issue_refresh=False,
        access_ttl=timedelta(minutes=minutes),
    )


async def get_me(user_id: UUID, db: AsyncSession) -> dict:
    """Return the user row plus the computed `profile_complete` flag.

    A profile is "complete" when all the fields the trader UI needs before
    deposits / trading become available are populated. Demo accounts and
    staff (admin/employee) auto-pass — they don't need to fill the gate."""
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise AuthServiceError("User not found", 404)

    if user.is_demo or user.role in ("admin", "super_admin", "employee", "manager", "support"):
        complete = True
    else:
        complete = bool(
            (user.first_name or "").strip()
            and (user.last_name or "").strip()
            and (user.phone or "").strip()
            and (user.country or "").strip()
            and (user.address or "").strip()
            and (user.city or "").strip()
            and (user.state or "").strip()
            and (user.postal_code or "").strip()
            and user.date_of_birth is not None
        )

    # Onboarding gate inputs. The trader app's OnboardingGate reads these
    # to decide which steps to render (profile / connect wallet / verify
    # email). Demo and staff accounts skip the gate entirely — their
    # onboarding_complete is always True. For everyone else, ALL THREE of
    # profile_complete, wallet_linked, and email_verified must be true.
    #
    # Grandfather rule: users created before the email + wallet
    # mandate landed (commit d862363, 2026-05-08) were trading on the
    # platform under the old rules. Retroactively forcing them into
    # OTP + wallet linking traps them in a non-dismissible modal on
    # next login. They're treated as onboarded; per-action checks
    # (e.g. wallet required for withdrawal) still apply when they
    # actually try to move money.
    ONBOARDING_RULE_CUTOFF = datetime(2026, 5, 8, tzinfo=timezone.utc)
    is_wallet_placeholder = bool(
        (user.email or "").lower().endswith("@wallet.swisscresta.local")
    )
    wallet_linked = bool((user.wallet_address or "").strip())
    email_verified = bool(getattr(user, "email_verified", False))
    is_pre_policy = (
        user.created_at is not None and user.created_at < ONBOARDING_RULE_CUTOFF
    )
    # Wallet linking gate — temporarily False while the wallet feature
    # is still being completed (frontend mirror: WALLET_LINK_REQUIRED in
    # OnboardingGate.tsx, and the same flag in
    # packages/common/src/auth.require_onboarded — keep all three in sync).
    # Per-action wallet checks (e.g. wallet required for withdrawal)
    # still apply independently of this flag.
    WALLET_LINK_REQUIRED = False
    wallet_ok = wallet_linked if WALLET_LINK_REQUIRED else True
    placeholder_block = is_wallet_placeholder if WALLET_LINK_REQUIRED else False
    if (
        user.role in ("admin", "super_admin", "employee")
        or bool(user.is_demo)
        or is_pre_policy
    ):
        onboarding_complete = True
    else:
        onboarding_complete = bool(
            complete and wallet_ok and email_verified and not placeholder_block
        )

    return {
        "id": user.id,
        "email": user.email,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "phone": user.phone,
        "country": user.country,
        "address": user.address,
        "city": user.city,
        "state": user.state,
        "postal_code": user.postal_code,
        "date_of_birth": user.date_of_birth,
        "role": user.role,
        "status": user.status,
        "kyc_status": user.kyc_status,
        "is_demo": bool(user.is_demo),
        "main_wallet_balance": float(user.main_wallet_balance or 0),
        "two_factor_enabled": bool(user.two_factor_enabled),
        "language": user.language or "en",
        "theme": user.theme or "dark",
        "profile_complete": complete,
        "wallet_address": user.wallet_address,
        "wallet_linked": wallet_linked,
        "email_verified": email_verified,
        "is_wallet_placeholder": is_wallet_placeholder,
        "onboarding_complete": onboarding_complete,
        "has_password": bool(user.password_hash),
        "has_google": bool(user.google_id),
        "created_at": user.created_at,
    }


async def logout_user(user_id: UUID, request: Request, db: AsyncSession) -> JSONResponse:
    ua = (request.headers.get("user-agent") or "").strip()
    db.add(UserAuditLog(
        user_id=user_id, action_type="LOGOUT",
        ip_address=client_ip_for_inet(request),
        device_info=ua[:2048] if ua else None,
    ))
    await db.execute(
        update(UserRefreshToken).where(
            UserRefreshToken.user_id == user_id,
            UserRefreshToken.revoked.is_(False),
        ).values(revoked=True)
    )
    result = await db.execute(
        select(UserSession).where(UserSession.user_id == user_id, UserSession.is_active == True)
    )
    for s in result.scalars().all():
        s.is_active = False
        await invalidate_session_cache(s.id)  # H-AUTH-3: make revocation instant
    await db.commit()

    resp = JSONResponse(content={"message": "Logged out"})
    clear_auth_cookies(resp, request)
    return resp

