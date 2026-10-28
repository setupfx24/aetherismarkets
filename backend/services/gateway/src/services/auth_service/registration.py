"""Auth Service — Registration, login, token management, demo user, 2FA, password reset."""
import logging
import secrets
from datetime import datetime
from decimal import Decimal

from fastapi import Request
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.config import get_settings
from packages.common.src.rate_limit import rate_limit_http
from packages.common.src.models import (
    User, TradingAccount, AccountGroup,
)
from packages.common.src.auth import (
    hash_password,
)

from packages.common.src.email_branding import apply_email_brand

logger = logging.getLogger("auth_service")

DEMO_SHARED_EMAIL = "demo@swisscresta.com"
DEMO_STARTING_BALANCE = Decimal("10000")

_rate_buckets: dict[str, list[float]] = {}


# ─── Exceptions ───────────────────────────────────────────────────────────

from ._helpers import AuthServiceError, _consume_referral, _enforce_2fa, _send_welcome_email, apply_tenant_attribution, assert_same_origin_or_tenant, generate_account_number, issue_auth_json_response


async def register_user(
    email: str,
    password: str,
    first_name: str,
    last_name: str,
    phone: str | None,
    country: str | None,
    referral_code: str | None,
    request: Request,
    db: AsyncSession,
) -> JSONResponse:
    await assert_same_origin_or_tenant(request, db)
    from packages.common.src.settings_store import get_bool_setting

    rate_limit_http(request, "register", 15, 3600.0)
    if await get_bool_setting("maintenance_mode", False):
        raise AuthServiceError(
            "Platform is under maintenance. Registrations are temporarily disabled.", 503
        )
    if not await get_bool_setting("allow_new_registrations", True):
        raise AuthServiceError("New registrations are currently disabled", 403)

    existing = await db.execute(
        select(User).where(func.lower(User.email) == email.lower())
    )
    existing_user = existing.scalar_one_or_none()
    if existing_user is not None:
        # H-AUTH-4: no "reclaim" of an existing account — verified or not.
        # Overwriting an unverified stub in place let anyone reset another
        # in-progress signup's credentials/profile. Registration goes through
        # the OTP-first pending flow (start/verify); this legacy helper is no
        # longer wired to /auth/register and refuses any existing address.
        raise AuthServiceError("Email already registered")

    user = User(
        email=email,
        password_hash=hash_password(password),
        first_name=first_name,
        last_name=last_name,
        phone=phone,
        country=country,
        role="user",
        status="active",
        kyc_status="pending",
    )
    db.add(user)
    await db.flush()

    if referral_code:
        await _consume_referral(db, user.id, referral_code)
    await apply_tenant_attribution(db, user, referral_code, request)

    response = await issue_auth_json_response(
        user, request, db, status_code=201, user_audit_action="REGISTER",
    )
    # Welcome email is sent later, once the user has verified their email
    # and completed their profile (handled in profile_service.update_profile).
    # Firing it here used to mean the welcome arrived before the OTP code,
    # which confused new signups.
    return response


async def _ensure_shared_demo_user(db: AsyncSession) -> User:
    from packages.common.src.settings_store import get_int_setting

    result = await db.execute(select(User).where(User.email == DEMO_SHARED_EMAIL))
    existing = result.scalar_one_or_none()
    if existing:
        if not existing.is_demo:
            raise AuthServiceError("This email is reserved for the platform demo account", 403)
        return existing

    # default_leverage retained for any future demo-side leverage tweak.
    await get_int_setting("default_leverage", 100)
    demo_password = secrets.token_urlsafe(32)
    user = User(
        email=DEMO_SHARED_EMAIL,
        password_hash=hash_password(demo_password),
        first_name="Demo", last_name="Trader",
        role="user", status="active", kyc_status="pending",
        is_demo=True, two_factor_enabled=False, two_factor_secret=None,
    )
    db.add(user)
    await db.flush()

    # Demo users get a demo account only — no Standard/real account is
    # provisioned. Previously we created both, which surfaced a $0 real
    # account in the picker for everyone who clicked "Try with demo".
    demo_group = await db.execute(select(AccountGroup).where(AccountGroup.name == "Demo").limit(1))
    dg = demo_group.scalars().first()
    db.add(TradingAccount(
        user_id=user.id, account_group_id=dg.id if dg else None,
        account_number=generate_account_number(),
        balance=DEMO_STARTING_BALANCE, equity=DEMO_STARTING_BALANCE, free_margin=DEMO_STARTING_BALANCE,
        leverage=100, currency="USD", is_demo=True,
    ))
    await db.flush()
    return user


async def _ensure_demo_trading_account(db: AsyncSession, user: User) -> None:
    # NOTE: admin can provision multiple demo accounts for a user, so this
    # existence check MUST tolerate multiple rows — use .first(), not
    # scalar_one_or_none() which raises MultipleResultsFound on 2+ matches.
    q = await db.execute(
        select(TradingAccount.id)
        .where(TradingAccount.user_id == user.id, TradingAccount.is_demo == True)
        .limit(1)
    )
    if q.scalars().first() is not None:
        return
    demo_group = await db.execute(select(AccountGroup).where(AccountGroup.name == "Demo").limit(1))
    dg = demo_group.scalars().first()
    db.add(TradingAccount(
        user_id=user.id, account_group_id=dg.id if dg else None,
        account_number=generate_account_number(),
        balance=DEMO_STARTING_BALANCE, equity=DEMO_STARTING_BALANCE, free_margin=DEMO_STARTING_BALANCE,
        leverage=100, currency="USD", is_demo=True,
    ))
    await db.flush()


async def demo_login(request: Request, db: AsyncSession) -> JSONResponse:
    rate_limit_http(request, "demo-login", 30, 60.0)
    user = await _ensure_shared_demo_user(db)
    await _ensure_demo_trading_account(db, user)
    if user.status == "banned":
        raise AuthServiceError("Account has been banned", 403)
    if user.status == "blocked":
        raise AuthServiceError("Account has been blocked", 403)
    return await issue_auth_json_response(user, request, db, user_audit_action="LOGIN")


async def google_oauth(
    id_token_str: str,
    referral_code: str | None,
    request: Request,
    db: AsyncSession,
    totp_code: str | None = None,
) -> JSONResponse:
    """Verify a Google id_token and sign the user in. Creates a new user, links to an
    existing email-based account, or returns the existing google-linked user."""
    await assert_same_origin_or_tenant(request, db)
    rate_limit_http(request, "google-oauth", 30, 60.0)

    st = get_settings()
    if not st.GOOGLE_CLIENT_ID:
        raise AuthServiceError("Google sign-in is not configured", 503)

    # Imported lazily so the rest of auth_service does not require google-auth
    # to be installed in environments that don't enable Google sign-in.
    try:
        from google.oauth2 import id_token as google_id_token  # type: ignore
        from google.auth.transport import requests as google_requests  # type: ignore
    except ImportError:
        raise AuthServiceError("Google sign-in dependency missing on server", 503)

    try:
        claims = google_id_token.verify_oauth2_token(
            id_token_str,
            google_requests.Request(),
            audience=st.GOOGLE_CLIENT_ID,
        )
    except ValueError as e:
        # Defensive: log without echoing the raw token payload back to the client.
        logger.warning("google id_token verification failed: %s", e)
        raise AuthServiceError("Invalid Google token", 401)

    # Issuer must be Google. verify_oauth2_token already checks this in current
    # versions of google-auth, but we re-validate explicitly so the contract is
    # part of *our* code and survives library upgrades.
    if claims.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise AuthServiceError("Invalid token issuer", 401)

    # Authorized party (azp) — when set, must match our client id. Belt-and-braces
    # against a token minted for a different (sibling) client in the same project.
    azp = claims.get("azp")
    if azp and azp != st.GOOGLE_CLIENT_ID:
        raise AuthServiceError("Invalid authorized party", 401)

    if not claims.get("email_verified"):
        raise AuthServiceError("Google account email is not verified", 401)

    google_id = str(claims.get("sub") or "").strip()
    email = str(claims.get("email") or "").strip().lower()
    if not google_id or not email:
        raise AuthServiceError("Google token missing required claims", 401)

    first_name = (claims.get("given_name") or "").strip()
    last_name = (claims.get("family_name") or "").strip()

    is_new = False
    # Lookup-by-google_id first. with_for_update() takes a row lock so a racing
    # second request for the same google account can't double-insert.
    user = (
        await db.execute(
            select(User).where(User.google_id == google_id).with_for_update().execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()

    if user is None:
        # No google-linked row — try to link to an existing password account by email.
        # Lock the row so concurrent google logins for the same email serialize.
        user = (
            await db.execute(
                select(User).where(func.lower(User.email) == email).with_for_update().execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if user is not None:
            # Reject linking if this email is already bound to a *different* google account.
            if user.google_id and user.google_id != google_id:
                raise AuthServiceError(
                    "Email is already linked to another Google account", 409
                )
            if not user.google_id:
                user.google_id = google_id
            # Linking proves the user controls this Google-verified
            # mailbox (we checked email_verified above), so promote
            # email_verified so the OnboardingGate stops asking them
            # for an OTP they already passed at Google.
            if not user.email_verified:
                user.email_verified = True
                user.email_verified_at = datetime.utcnow()
        else:
            user = User(
                email=email,
                password_hash=None,  # OAuth-only — no password
                google_id=google_id,
                first_name=first_name,
                last_name=last_name,
                role="user",
                status="active",
                kyc_status="pending",
                is_demo=False,
                language="en",
                theme="dark",
                # Google verifies the user's mailbox upstream and we
                # validated the email_verified claim above. Skip our
                # own OTP — it would just re-prove what Google already
                # proved, and was the cause of "verification email
                # going to Google signups" UX bug.
                email_verified=True,
                email_verified_at=datetime.utcnow(),
            )
            db.add(user)
            await db.flush()
            is_new = True
            if referral_code:
                await _consume_referral(db, user.id, referral_code)
            await apply_tenant_attribution(db, user, referral_code, request)

    if user.status == "banned":
        raise AuthServiceError("Account has been banned", 403)
    if user.status == "blocked":
        raise AuthServiceError("Account has been blocked", 403)

    # M: enforce 2FA on Google sign-in too (was password-login only).
    await _enforce_2fa(user, totp_code, db)

    # Same staff-only block as login_user(): if a staff user happens to
    # have the trader Google flow hit their existing email, refuse to
    # mint a trader session for them. New OAuth signups always default
    # to role="user" above, so this only fires for pre-existing staff.
    if user.role in ("admin", "super_admin", "employee", "manager", "support"):
        raise AuthServiceError(
            "Staff accounts must sign in via the admin portal.", 403
        )

    # Single commit point — issue_auth_json_response below adds session + refresh
    # rows and commits once. Any failure above raises before commit, so the
    # outer route handler's rollback restores a clean state.
    response = await issue_auth_json_response(
        user, request, db,
        status_code=201 if is_new else 200,
        user_audit_action="OAUTH_GOOGLE_REGISTER" if is_new else "OAUTH_GOOGLE_LOGIN",
        audit_metadata={"google_sub": google_id, "google_email": email},
    )
    # Welcome email only for first-time Google signups — returning users
    # logging in via Google have already received it. Google's email is
    # already verified upstream so we send the welcome at OAuth time
    # rather than waiting for profile completion; flip the flag so the
    # profile path doesn't double-send.
    if is_new:
        await apply_email_brand(db, user)
        _send_welcome_email(user, via_google=True)
        user.welcome_email_sent = True
        await db.commit()
    return response

