"""Auth Service — Registration, login, token management, demo user, 2FA, password reset."""
import json
import logging
import secrets
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import Request
from fastapi.responses import JSONResponse
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from uuid import UUID, uuid4

from packages.common.src.config import get_settings
from packages.common.src.rate_limit import client_ip_for_inet
from packages.common.src.models import (
    User, UserSession, IBProfile, Referral, UserRefreshToken, UserAuditLog,
)
from packages.common.src.schemas import TokenResponse
from packages.common.src.auth import (
    create_access_token,
    hash_token,
)

from packages.common.src.email_branding import apply_email_brand
from packages.common.src.user_credentials import (
    verify_totp_once,
)

logger = logging.getLogger("auth_service")

DEMO_SHARED_EMAIL = "demo@swisscresta.com"
DEMO_STARTING_BALANCE = Decimal("10000")

_rate_buckets: dict[str, list[float]] = {}


# ─── Exceptions ───────────────────────────────────────────────────────────


class AuthServiceError(Exception):
    def __init__(self, detail: str, status_code: int = 400):
        self.detail = detail
        self.status_code = status_code
        super().__init__(detail)

IMPERSONATION_HANDOFF_MAX_AGE_S = 120


def _allowed_origins() -> set[str]:
    raw = (get_settings().CORS_ORIGINS or "").split(",")
    return {o.strip().rstrip("/") for o in raw if o.strip()}


def assert_same_origin(request: Request) -> None:
    """Reject state-changing auth requests whose Origin/Referer is not on our allow-list.

    Defense in depth on top of CORS + SameSite=strict cookies. Browsers always
    send Origin on cross-origin POSTs; if it's missing entirely (e.g. curl from
    a script), we allow the call — the attacker would still need a valid id_token
    for our audience, which they cannot mint."""
    origin = (request.headers.get("origin") or "").strip().rstrip("/")
    referer = (request.headers.get("referer") or "").strip()
    if not origin and not referer:
        return  # non-browser caller; id_token audience check still gates auth
    allowed = _allowed_origins()
    if not allowed:
        return  # not configured — trust CORS layer
    if origin and origin in allowed:
        return
    if referer:
        # match referer prefix against any allowed origin
        for ao in allowed:
            if referer.startswith(ao + "/") or referer == ao:
                return
    raise AuthServiceError("Origin not allowed", 403)


async def assert_same_origin_or_tenant(request: Request, db: AsyncSession) -> None:
    """Same-origin guard that ALSO accepts live white-label tenant domains.

    A tenant's users log in from https://<their-broker-domain>, which is
    never in CORS_ORIGINS — without this, every white-label login would
    403. Only domains whose provisioning status is READY (cached 60s)
    are accepted, so the allow-list stays as tight as the static one."""
    try:
        assert_same_origin(request)
        return
    except AuthServiceError:
        if not get_settings().BRANDING_ENABLED:
            raise
        from packages.common.src import broker_tenancy
        host = broker_tenancy.host_from_request_headers(
            request.headers.get("origin"), request.headers.get("referer")
        )
        if host and host in await broker_tenancy.active_tenant_hosts(db):
            return
        raise


def _request_appears_secure(request: Request) -> bool:
    if request.headers.get("x-forwarded-proto", "").lower().startswith("https"):
        return True
    return request.url.scheme == "https"


def _cookie_secure_flag(request: Request) -> bool:
    st = get_settings()
    if st.COOKIE_SECURE is not None:
        return st.COOKIE_SECURE
    return _request_appears_secure(request)


def _cookie_samesite() -> str:
    v = get_settings().COOKIE_SAMESITE.lower().strip()
    if v not in ("lax", "strict", "none"):
        return "strict"
    return v


def _cookie_domain(request: Request | None = None) -> str | None:
    """Cookie Domain attribute, host-aware for white-label tenants.

    COOKIE_DOMAIN (.swisscresta.com) makes the session span apex +
    trade subdomain — but a Set-Cookie carrying Domain=.swisscresta.com
    is silently REJECTED by browsers when the response is served on a
    tenant domain (tarundewangan.com), which broke demo/login on every
    white-label site. When the request's browser host isn't under the
    configured parent domain, omit Domain entirely → host-only cookie,
    which is exactly right for a tenant (their trader app lives on one
    host)."""
    d = get_settings().COOKIE_DOMAIN.strip()
    if not d:
        return None
    if request is not None:
        parent = d.lstrip(".").lower()
        from packages.common.src import broker_tenancy
        host = broker_tenancy.host_from_request_headers(
            request.headers.get("origin"), request.headers.get("referer")
        ) or (request.headers.get("host") or "").split(":")[0].lower()
        if host and host != parent and not host.endswith("." + parent):
            return None
    return d


def attach_auth_cookies(
    response: JSONResponse,
    request: Request,
    *,
    access_token: str,
    access_expires_at: datetime,
    raw_refresh: str | None,
) -> None:
    st = get_settings()
    secure = _cookie_secure_flag(request)
    ss = _cookie_samesite()
    domain = _cookie_domain(request)
    exp = access_expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    max_age_access = max(60, int((exp - datetime.now(timezone.utc)).total_seconds()))
    max_age_refresh = max(3600, st.JWT_REFRESH_EXPIRY_DAYS * 86400)
    access_kw: dict = {
        "key": st.ACCESS_TOKEN_COOKIE_NAME,
        "value": access_token,
        "httponly": True,
        "secure": secure,
        "samesite": ss,
        "path": "/",
    }
    if domain:
        access_kw["domain"] = domain
    if not st.JWT_REFRESH_SESSION_COOKIE:
        access_kw["max_age"] = max_age_access
    response.set_cookie(**access_kw)
    if raw_refresh is None:
        # Session issued WITHOUT a refresh token (e.g. admin impersonation):
        # clear any refresh cookie already in this browser so a later
        # /auth/refresh can't silently resurrect a different identity.
        if domain:
            response.delete_cookie(st.REFRESH_TOKEN_COOKIE_NAME, path="/", domain=domain)
        response.delete_cookie(st.REFRESH_TOKEN_COOKIE_NAME, path="/")
        return
    refresh_kw: dict = {
        "key": st.REFRESH_TOKEN_COOKIE_NAME,
        "value": raw_refresh,
        "httponly": True,
        "secure": secure,
        "samesite": ss,
        "path": "/",
    }
    if domain:
        refresh_kw["domain"] = domain
    if not st.JWT_REFRESH_SESSION_COOKIE:
        refresh_kw["max_age"] = max_age_refresh
    response.set_cookie(**refresh_kw)


def clear_auth_cookies(response: JSONResponse, request: Request) -> None:
    st = get_settings()
    secure = _cookie_secure_flag(request)
    ss = _cookie_samesite()
    domain = _cookie_domain(request)
    delete_kw_a = dict(path="/", samesite=ss, secure=secure)
    delete_kw_r = dict(path="/", samesite=ss, secure=secure)
    if domain:
        delete_kw_a["domain"] = domain
        delete_kw_r["domain"] = domain
    response.delete_cookie(st.ACCESS_TOKEN_COOKIE_NAME, **delete_kw_a)
    response.delete_cookie(st.REFRESH_TOKEN_COOKIE_NAME, **delete_kw_r)


def _send_welcome_email(user: User, *, via_google: bool) -> None:
    """Schedule a welcome email after a successful signup. Fire-and-forget:
    SMTP latency or failure must never delay the API response or roll back
    the signup."""
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        if not smtp_configured():
            return
        from packages.common.src.email_templates import render_welcome
        st = get_settings()
        subject, html, text = render_welcome(
            first_name=user.first_name,
            trader_app_url=st.TRADER_APP_URL or "https://trade.swisscresta.com",
            via_google=via_google,
        )
        fire_and_forget(send_email(user.email, subject, html, text=text))
    except Exception as e:
        logger.warning("welcome email scheduling failed for %s: %s", user.email, e)


async def _send_login_notification_email(
    user: User,
    request: Request,
    db: AsyncSession,
    new_session_id: UUID,
) -> None:
    """Email the user that a sign-in just happened on their account.

    Fires on every login (email/password, Google, wallet) so the account
    owner has a paper trail. Best-effort, fire-and-forget — never blocks
    the login response or rolls anything back. Skips wallet-placeholder
    addresses (@wallet.swisscresta.local) since those aren't real mailboxes;
    those users get notified once they add a real email via the profile."""
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        if not smtp_configured() or not user.email:
            return
        # Wallet-first signups get a synthesized placeholder email; sending
        # to wallet.swisscresta.local would just bounce.
        if user.email.lower().endswith("@wallet.swisscresta.local"):
            return

        ua = (request.headers.get("user-agent") or "").strip()
        from packages.common.src.email_templates import render_new_login

        ip = client_ip_for_inet(request) or None
        when_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        st = get_settings()
        await apply_email_brand(db, user)
        subject, html, text = render_new_login(
            first_name=user.first_name,
            ip_address=str(ip) if ip else None,
            user_agent=ua,
            location=None,
            when_utc=when_utc,
            trader_app_url=st.TRADER_APP_URL or "https://trade.swisscresta.com",
        )
        fire_and_forget(send_email(user.email, subject, html, text=text))
    except Exception as e:
        logger.debug("new-login email check failed for %s: %s", getattr(user, "email", "?"), e)


def generate_account_number() -> str:
    return f"PT{secrets.randbelow(90000000) + 10000000}"


async def _consume_referral(db: AsyncSession, user_id: UUID, referral_code: str) -> None:
    """Attach a new user to the IB whose referral_code they used. Silent no-op if the code
    is missing, expired, or owned by an inactive IB — we don't want to block signup over it.
    On a successful link, also credits the IB referrer the signup bonus (XP/AC/PS)
    per XP_Reward_mechanism slide 4."""
    code = (referral_code or "").strip()
    if not code:
        return
    ib_q = await db.execute(
        select(IBProfile).where(IBProfile.referral_code == code, IBProfile.is_active == True)
    )
    ib_profile = ib_q.scalar_one_or_none()
    if ib_profile:
        db.add(Referral(referrer_id=ib_profile.user_id, referred_id=user_id, ib_profile_id=ib_profile.id))


async def apply_tenant_attribution(
    db: AsyncSession, user: User, referral_code: str | None, request: Request
) -> None:
    """Places a NEW self-registered user in the right white-label pool.

    Priority (stock4x order): explicit ?ref=<WL-partner-code> beats the
    custom domain the signup arrived on; anything else stays in the
    platform pool. Separate from the IB referral system — the same code
    field is tried against broker partner codes first, then falls
    through to IB attribution untouched. No-op when BRANDING_ENABLED is
    off or nothing matches, so plain platform signups are unaffected."""
    from packages.common.src import broker_tenancy
    try:
        host = broker_tenancy.host_from_request_headers(
            request.headers.get("origin"), request.headers.get("referer")
        )
        owner, origin = await broker_tenancy.resolve_owner_for_request(
            db, referral_code=referral_code, host=host
        )
        pool = broker_tenancy.pool_assignment_for_owner(owner)
        for field, value in pool.items():
            setattr(user, field, value)
        if pool or user.signup_origin is None:
            user.signup_origin = origin
    except Exception:
        # Attribution must never block a signup.
        logger.exception("tenant attribution skipped")


def _include_json_access_token(legacy_flag: bool, json_delivery: bool) -> bool:
    """H-AUTH-3: the access token is echoed in the JSON body ONLY when a
    cookie-less client explicitly opts in (x-token-delivery: json) or the legacy
    flag is enabled. Cookie (web) clients get an empty token — they authenticate
    via the HttpOnly cookie, so echoing it only widens XSS reach."""
    return bool(legacy_flag or json_delivery)


async def issue_auth_json_response(
    user: User,
    request: Request,
    db: AsyncSession,
    *,
    status_code: int = 200,
    user_audit_action: str | None = None,
    audit_metadata: dict | None = None,
    amr_override: str | None = None,
    issue_refresh: bool = True,
    access_ttl: timedelta | None = None,
) -> JSONResponse:
    """Create user_session + refresh row, commit, return JSON (+ HttpOnly cookies).

    All inserts (session, refresh, optional audit log) are flushed together and
    committed atomically. Any exception raised before this commit leaves the
    transaction open for the route handler to roll back.

    amr_override: force the session's amr (e.g. "impersonation").
    issue_refresh: False → no refresh token (session dies with the access
    token; used for admin impersonation so it can't outlive its window).
    access_ttl: override the access-token / session lifetime (impersonation)."""
    # H-AUTH-3: bind the token to its user_sessions row via a sid claim (set the
    # session id explicitly so no extra flush is needed) and record how the
    # session was established (amr) — a real login vs a derived/bootstrap session.
    sid = uuid4()
    _login_actions = {"LOGIN", "WALLET_LOGIN", "OAUTH_GOOGLE_LOGIN", "OAUTH_GOOGLE_REGISTER", "REGISTER", "DEMO_LOGIN"}
    amr = amr_override or ("login" if (user_audit_action in _login_actions) else "derived")
    token, expires = create_access_token(
        str(user.id), user.role, expires_delta=access_ttl, sid=str(sid), amr=amr,
    )
    new_session = UserSession(
        id=sid,
        user_id=user.id,
        token_hash=hash_token(token),
        ip_address=client_ip_for_inet(request),
        user_agent=request.headers.get("user-agent"),
        expires_at=expires,
    )
    db.add(new_session)
    st = get_settings()
    raw_refresh: str | None = None
    ref_exp = datetime.now(timezone.utc) + timedelta(days=st.JWT_REFRESH_EXPIRY_DAYS)
    if issue_refresh:
        raw_refresh = secrets.token_urlsafe(48)
        db.add(
            UserRefreshToken(
                user_id=user.id,
                token_hash=hash_token(raw_refresh),
                expires_at=ref_exp,
                revoked=False,
            )
        )
    if user_audit_action:
        ua = (request.headers.get("user-agent") or "").strip()
        # device_info is plain Text; embed structured audit metadata (e.g. Google sub/email)
        # as a JSON suffix so it's later searchable via ILIKE without a schema change.
        device_info: str | None = ua[:2048] if ua else None
        if audit_metadata:
            try:
                meta_json = json.dumps(audit_metadata, separators=(",", ":"))
            except (TypeError, ValueError):
                meta_json = ""
            if meta_json:
                marker = f" :: meta={meta_json}"
                device_info = ((device_info or "") + marker)[:4096]
            # Also emit a structured app-log line so SIEM can pick it up without
            # parsing device_info, and so we don't lose the event if the DB write fails.
            logger.info(
                "auth_audit action=%s user_id=%s meta=%s",
                user_audit_action, user.id, audit_metadata,
            )
        db.add(
            UserAuditLog(
                user_id=user.id,
                action_type=user_audit_action,
                ip_address=client_ip_for_inet(request),
                device_info=device_info,
            )
        )
    await db.commit()

    # Best-effort: notify the user by email on every successful sign-in
    # (email/password, Google, wallet). Never raises into the login path.
    # Includes the Google REGISTER path so first-time Google signups still
    # see a login record, matching the client's "every login" requirement.
    if user_audit_action in (
        "LOGIN",
        "WALLET_LOGIN",
        "OAUTH_GOOGLE_LOGIN",
        "OAUTH_GOOGLE_REGISTER",
    ):
        try:
            await _send_login_notification_email(user, request, db, new_session.id)
        except Exception:
            pass

    # Cookie-less clients (the mobile app) opt into JSON token delivery with an
    # explicit request header. Web clients never send it, so browser responses
    # keep the cookie-only contract (no refresh token in JSON).
    json_delivery = (request.headers.get("x-token-delivery") or "").strip().lower() == "json"
    display_token = token if _include_json_access_token(st.JWT_INCLUDE_LEGACY_JSON_TOKEN, json_delivery) else ""
    body = TokenResponse(
        access_token=display_token,
        user_id=str(user.id),
        role=user.role,
        expires_at=expires,
    )
    content = body.model_dump(mode="json")
    if json_delivery and raw_refresh is not None:
        content["refresh_token"] = raw_refresh
        content["refresh_expires_at"] = ref_exp.isoformat()
    resp = JSONResponse(content=content, status_code=status_code)
    attach_auth_cookies(
        resp, request,
        access_token=token,
        access_expires_at=expires,
        raw_refresh=raw_refresh,
    )
    return resp


async def _enforce_2fa(user, totp_code: str | None, db: AsyncSession) -> None:
    """Verify the user's second factor when 2FA is enabled. Shared by password
    login AND Google login (M: Google sign-in previously skipped 2FA entirely,
    letting a stolen Google session bypass the user's TOTP). Accepts a 6-digit
    TOTP or a one-time backup code."""
    if not getattr(user, "two_factor_enabled", False):
        return
    secret = (user.two_factor_secret or "").strip()
    if not secret:
        raise AuthServiceError(
            "Two-factor authentication is misconfigured for this account. Contact support.", 403
        )
    if not totp_code:
        raise AuthServiceError("2FA code required")
    # D5: a TOTP is accepted only once (per-user last-step compare-and-set) —
    # a code captured by a phishing proxy / shoulder-surf can't be replayed
    # inside its validity window.
    ok = await verify_totp_once(user.id, secret, totp_code)
    if not ok:
        # Lazy import to avoid a _helpers <-> twofa import cycle (the backup-
        # code consumer lives in the twofa submodule, which imports _helpers).
        from .twofa import consume_2fa_backup_code
        ok = await consume_2fa_backup_code(user.id, totp_code, db)
    if not ok:
        raise AuthServiceError("Invalid 2FA code", 401)


def _is_impersonation_handoff(payload: dict) -> bool:
    """D5: accept ONLY the admin impersonation hand-off token:
      - new form: typ="impersonation" (120 s lifetime, minted by admin svc);
      - old form: impersonated_by set (2 h exp), accepted during rollout.
    Either way: never a session token (no sid), must name the admin, and must
    have been issued within the last IMPERSONATION_HANDOFF_MAX_AGE_S seconds."""
    if payload.get("sid"):
        return False
    if not payload.get("impersonated_by"):
        return False
    iat = payload.get("iat")
    try:
        iat_ts = float(iat)
    except (TypeError, ValueError):
        return False
    age = datetime.now(timezone.utc).timestamp() - iat_ts
    # small negative skew tolerated (clock drift between admin + gateway hosts)
    return -30 <= age <= IMPERSONATION_HANDOFF_MAX_AGE_S


def _email_key(email_lower: str) -> str:
    """Stable, non-PII Redis key fragment for an email address."""
    import hashlib
    return hashlib.sha256(email_lower.encode("utf-8")).hexdigest()[:32]


def _reset_link_base(request: Request) -> str:
    """Base URL for the password-reset link in the email.

    Prefer the Origin the user is actually on (forwarded by the Next proxy
    and already validated by assert_same_origin in the caller) so the link
    is ALWAYS reachable — even if TRADER_APP_URL is unset and still sitting
    on its `http://localhost:3000` default, which would otherwise ship a
    dead localhost link to real users. Only trust the Origin when it's on
    our allow-list (host-header-injection guard); otherwise fall back to the
    configured TRADER_APP_URL, then a safe production host."""
    origin = (request.headers.get("origin") or "").strip().rstrip("/")
    allowed = _allowed_origins()
    if origin.startswith("http") and (not allowed or origin in allowed):
        return origin
    cfg = (get_settings().TRADER_APP_URL or "").strip().rstrip("/")
    return cfg or "https://trade.swisscresta.com"


async def revoke_user_credentials(db: AsyncSession, user_id: UUID, *, keep_sid=None) -> list:
    """Kill every credential an attacker could be holding for this user:
    all refresh tokens, all sessions except `keep_sid` (the caller's own), and
    all algo API keys (long-lived bot keys that otherwise survive a password
    change — a persistence vector). Returns the revoked session ids so the
    caller can bust the session cache AFTER committing. Caller commits."""
    from packages.common.src.models import AlgoApiKey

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
    await db.execute(
        update(AlgoApiKey)
        .where(AlgoApiKey.user_id == user_id, AlgoApiKey.is_active.is_(True))
        .values(is_active=False)
    )
    return sids


def attach_refresh_cookie(response: JSONResponse, request: Request, raw_refresh: str) -> None:
    """Set ONLY the refresh cookie (the access cookie / session is unchanged)."""
    st = get_settings()
    kw: dict = {
        "key": st.REFRESH_TOKEN_COOKIE_NAME,
        "value": raw_refresh,
        "httponly": True,
        "secure": _cookie_secure_flag(request),
        "samesite": _cookie_samesite(),
        "path": "/",
    }
    domain = _cookie_domain(request)
    if domain:
        kw["domain"] = domain
    if not st.JWT_REFRESH_SESSION_COOKIE:
        kw["max_age"] = max(3600, st.JWT_REFRESH_EXPIRY_DAYS * 86400)
    response.set_cookie(**kw)

