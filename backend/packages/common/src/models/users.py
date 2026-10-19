"""Users, sessions, KYC docs, audit + IP logs, employees."""
import uuid
from datetime import datetime

from sqlalchemy import (
    Column, String, Boolean, Integer, DateTime, ForeignKey, Text, Numeric,
)
from sqlalchemy.dialects.postgresql import UUID, INET, JSONB, ARRAY
from sqlalchemy.orm import relationship

from ..database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email = Column(String(255), unique=True, nullable=False, index=True)
    # OTP-verified email flag. Set TRUE when:
    #   • Google sign-in (Google verifies upstream — backfilled by 0041)
    #   • User completes /auth/email/verify-otp
    # Stays FALSE for password-only signups (until OTP) and for wallet-first
    # signups with the placeholder @wallet.swisscresta.local email.
    email_verified = Column(Boolean, nullable=False, default=False, server_default="false")
    email_verified_at = Column(DateTime(timezone=True), nullable=True)
    # Flips True the first time profile completion finishes successfully so
    # the welcome email never gets re-sent on later profile edits.
    welcome_email_sent = Column(Boolean, nullable=False, default=False, server_default="false")
    phone = Column(String(20))
    password_hash = Column(String(255), nullable=True)  # nullable for OAuth-only users
    google_id = Column(String(64), nullable=True, index=True)  # Google `sub` claim if signed in via Google
    first_name = Column(String(100))
    last_name = Column(String(100))
    date_of_birth = Column(DateTime)
    country = Column(String(100))
    address = Column(Text)
    city = Column(String(100))
    state = Column(String(100))
    postal_code = Column(String(20))

    # ── KYC identifiers (alembic 0066) ──────────────────────────────────
    # PAN is held in full: a tax identifier a broker is expected to keep.
    pan_number = Column(String(10))
    # Aadhaar deliberately is NOT. Only the last four digits — the part
    # regulators and clients expect to see — plus a keyed HMAC of the full
    # number. The HMAC answers "is this Aadhaar already on another account?"
    # through a unique index, while a leak of these columns yields nothing
    # reusable and we never hold a full Aadhaar we would then have to
    # protect. The number cannot be recovered from either column.
    aadhaar_last4 = Column(String(4))
    aadhaar_hash = Column(String(64))
    # Profile avatar — JSON string for a preset avatar, or a data-URI / URL for
    # a user photo. Null = use the default app avatar.
    avatar = Column(Text, nullable=True)
    role = Column(String(20), default="user")
    status = Column(String(20), default="active")
    kyc_status = Column(String(20), default="pending")
    # KYC reminder cadence stage: 0 = none sent, 1 = 3-day reminder fired,
    # 2 = 7-day reminder fired (terminal — no further reminders).
    kyc_reminder_stage = Column(Integer, default=0, server_default="0", nullable=False)
    is_demo = Column(Boolean, default=False)
    # When TRUE the trader is routed to swap-free (Islamic) account groups
    # by default and is exempt from the overnight leverage fee engine.
    is_islamic = Column(Boolean, default=False, server_default="false")
    # Set to TRUE when the user holds an active VipPass (mirrored on User
    # for fast lookup at reward-application time). Gated by
    # system_settings.vip_pass_enabled until token economics land.
    is_vip = Column(Boolean, default=False, server_default="false")
    two_factor_enabled = Column(Boolean, default=False)
    two_factor_secret = Column(String(255))
    language = Column(String(10), default="en")
    theme = Column(String(10), default="dark")
    book_type = Column(String(1), default="B", server_default="B")  # 'A' (LP routed) or 'B' (internal)

    # ── White-label tenancy (ported from the stock4x broker model) ──────
    # A white-label BROKER is a users row with role='broker' plus a
    # broker_profiles row (branding, permissions, rental terms).
    #
    # assigned_broker_id: the broker that owns/minted this user. NULL means
    # the user belongs to the platform pool (plain swisscresta.com signup).
    # For a sub-broker row it points at the parent broker.
    assigned_broker_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True, index=True,
    )
    # Materialised broker ancestry, root-first, NOT including self. Lets us
    # scope an entire subtree (sub-brokers + their clients) with a single
    # GIN-indexed containment query:
    #     users.broker_ancestry @> ARRAY[broker_id]
    # Top-level broker: []. Sub-broker: [top_broker.id]. A client minted by
    # a sub-broker: [top_broker.id, sub_broker.id].
    broker_ancestry = Column(
        ARRAY(UUID(as_uuid=True)), nullable=False,
        default=list, server_default="{}",
    )
    # Signup origin breadcrumb: 'platform' (direct swisscresta signup),
    # 'broker_referral' (?ref=<partner_code> link), 'custom_domain'
    # (signed up on a white-label tenant's own domain). NULL for rows
    # created before the white-label feature.
    signup_origin = Column(String(20), nullable=True)
    trading_blocked_until = Column(DateTime(timezone=True))
    main_wallet_balance = Column(Numeric(18, 8), nullable=False, default=0)
    # Lowercased EVM address (0x + 40 hex). Unique via the partial index
    # ix_users_wallet_address_lower (migration 0034). Set on first SIWE
    # sign-in or after a manual link from /profile/wallet/link.
    wallet_address = Column(String(42), nullable=True)
    # Wallet metadata added by 0042. wallet_chain is the chain id slug we
    # use throughout (eth | bsc | polygon | arbitrum | tron). The two
    # timestamps capture the most recent link/disconnect actions on this
    # account; on a fresh re-link, wallet_connected_at is set and
    # wallet_disconnected_at is cleared. The forensic trail of every prior
    # disconnect lives in the wallet_cooldowns table, not here.
    wallet_chain = Column(String(20), nullable=True)
    wallet_connected_at = Column(DateTime(timezone=True), nullable=True)
    wallet_disconnected_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)
    updated_at = Column(DateTime(timezone=True), default=datetime.utcnow, onupdate=datetime.utcnow)

    # Soft-delete marker (migration 0083). NULL = active, non-NULL = the
    # row has been "deleted" by an admin but is kept for audit / undo. The
    # Users page, Dashboard counts and login check filter deleted_at IS
    # NULL; a separate /users/deleted admin page shows the soft-deleted
    # roster with Restore + Permanently Delete actions.
    deleted_at = Column(DateTime(timezone=True), nullable=True)

    # NOTE (Section F): users.last_statement_month (VARCHAR(7), migration
    # 0076) is the monthly-statement engine's durable per-user claim. It is
    # deliberately NOT mapped here — only that engine touches it, via raw
    # SQL — so ORM INSERT/SELECT of users never depends on the column.

    # Section F: these collections used to be lazy="selectin", so EVERY User
    # load (including the selectin'd MasterAccount.user / Deposit.user /
    # Employee.user …) also fetched all of the user's trading accounts,
    # refresh tokens and reset tokens. Nothing in the backend reads them
    # through the relationship (all access is by explicit query on user_id),
    # so they are now raise_on_sql: an accidental lazy load fails loudly in
    # tests instead of silently issuing N extra queries per request. Use
    # selectinload(User.accounts) explicitly if a caller ever needs them.
    accounts = relationship("TradingAccount", back_populates="user", lazy="raise_on_sql")
    sessions = relationship("UserSession", back_populates="user")
    password_reset_tokens = relationship("PasswordResetToken", back_populates="user", lazy="raise_on_sql")
    refresh_tokens = relationship("UserRefreshToken", back_populates="user", lazy="raise_on_sql")


class UserSession(Base):
    __tablename__ = "user_sessions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    token_hash = Column(String(255), nullable=False)
    ip_address = Column(INET)
    user_agent = Column(Text)
    device_info = Column(JSONB)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)
    expires_at = Column(DateTime(timezone=True), nullable=False)

    user = relationship("User", back_populates="sessions")


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    token_hash = Column(String(255), nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)

    user = relationship("User", back_populates="password_reset_tokens")


class SensitiveActionChallenge(Base):
    """Polymorphic step-up auth challenge.

    Powers the async multi-roundtrip flows where the user must prove
    something out-of-band before a high-risk action proceeds:
      • email_change   — OTP to OLD email or fresh SIWE signature
      • wallet_link    — (future) extra verification beyond SIWE
      • wallet_disconnect — (future) async if password verification
                            isn't available inline
      • withdrawal     — (future) async if needed for thresholds
      • password_reset — existing flow uses its own table; new flows can
                          adopt this for parity

    Inline step-up (password / fresh SIWE signature in the same request
    body) does NOT use this table — those are stateless and verified on
    the spot.

    `challenge_data` is JSONB holding the per-method state:
      • method='otp_old_email' → {"code_hash": "<sha256>", "target": "old@…"}
      • method='siwe'          → {"nonce": "<hex>", "address": "<0x…>"}
      • method='totp'          → {"window": 1}  (future)
      • method='passkey'       → {"challenge": "<b64>"}  (future)

    `metadata` is JSONB holding the action-specific context the action
    handler will read after `verified_at` is set:
      • action='email_change' → {"target_email": "new@example.com"}
      • action='withdrawal'   → {"amount": "50.00", "currency": "USD"}
    """
    __tablename__ = "sensitive_action_challenges"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    action = Column(String(40), nullable=False)
    method = Column(String(40), nullable=False)
    challenge_data = Column(JSONB, nullable=True)
    challenge_metadata = Column("metadata", JSONB, nullable=True)
    attempts = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), nullable=False, default=datetime.utcnow)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    verified_at = Column(DateTime(timezone=True), nullable=True)
    consumed_at = Column(DateTime(timezone=True), nullable=True)


class EmailOtpCode(Base):
    """One-time-passcode for email verification.

    Issued by /auth/email/start-verification and consumed by
    /auth/email/verify-otp. The OTP itself is hashed with SHA-256 +
    a per-row salt so a DB read can't replay live codes. `target_email`
    is the address being verified — for the change-email flow this
    differs from users.email until the OTP succeeds, at which point
    we promote target_email → users.email and flip email_verified=true.
    """
    __tablename__ = "email_otp_codes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    target_email = Column(String(255), nullable=False)
    code_hash = Column(String(128), nullable=False)
    attempts = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), nullable=False, default=datetime.utcnow)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    consumed_at = Column(DateTime(timezone=True), nullable=True)


class UserRefreshToken(Base):
    __tablename__ = "user_refresh_tokens"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    token_hash = Column(String(255), nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    revoked = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)

    user = relationship("User", back_populates="refresh_tokens")


class WalletAuthNonce(Base):
    """Single-use nonces for SIWE (EIP-4361) sign-in and account-link flows.

    A row is inserted by `wallet_auth_service.issue_nonce()` and consumed by
    a single atomic `UPDATE … RETURNING` in `verify_signature()`. After
    consume, `consumed_at` is set so a replay of the same SIWE message
    returns 401. `expires_at` (default 5 min from creation) prevents stale
    nonces from accumulating; a periodic cleanup is not strictly required.
    """
    __tablename__ = "wallet_auth_nonces"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    address = Column(String(42), nullable=False)
    nonce = Column(String(64), nullable=False, unique=True)
    chain_id = Column(Integer, nullable=False)
    issued_for = Column(String(20), nullable=False, default="login")
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    ip_address = Column(INET)
    user_agent_hash = Column(String(64))
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    consumed_at = Column(DateTime(timezone=True))


class FundMoveApproval(Base):
    """Pending admin add-fund / deduct-fund actions awaiting a SECOND
    admin's approval (2-person rule). A single compromised finance-tier
    account cannot drain the platform — moves above the configured
    threshold land here as `status='pending'` and only the executor
    flips them to `executed` after a different admin signs off."""
    __tablename__ = "fund_move_approvals"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    action = Column(String(20), nullable=False)          # 'add_fund' | 'deduct_fund'
    target_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    target_account_id = Column(UUID(as_uuid=True))
    amount = Column(Numeric(18, 8), nullable=False)
    source = Column(String(20))
    description = Column(Text)
    requested_by = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    requested_at = Column(DateTime(timezone=True), default=datetime.utcnow)
    approved_by = Column(UUID(as_uuid=True), ForeignKey("users.id"))
    approved_at = Column(DateTime(timezone=True))
    rejected_by = Column(UUID(as_uuid=True), ForeignKey("users.id"))
    rejected_at = Column(DateTime(timezone=True))
    rejection_reason = Column(Text)
    status = Column(String(20), default="pending", nullable=False)
    executed_at = Column(DateTime(timezone=True))


class TwoFactorBackupCode(Base):
    """Bcrypt-hashed one-time codes for 2FA recovery. Generated at
    setup, displayed once, then only verified-and-burned on use."""
    __tablename__ = "user_2fa_backup_codes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    code_hash = Column(String(255), nullable=False)
    used_at = Column(DateTime(timezone=True))
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class IdempotencyKey(Base):
    """Cache of (scope, key_hash) → cached HTTP response so a network-
    blip retry of the same request returns the same answer instead of
    creating a duplicate row."""
    __tablename__ = "idempotency_keys"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    scope = Column(String(40), nullable=False)
    key_hash = Column(String(64), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    response_status = Column(Integer, nullable=False)
    response_json = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class KYCDocument(Base):
    __tablename__ = "kyc_documents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    document_type = Column(String(30), nullable=False)
    file_url = Column(Text, nullable=False)
    status = Column(String(20), default="pending")
    rejection_reason = Column(Text)
    reviewed_by = Column(UUID(as_uuid=True), ForeignKey("users.id"))
    reviewed_at = Column(DateTime(timezone=True))
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class IPLog(Base):
    __tablename__ = "ip_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    ip_address = Column(INET, nullable=False)
    action = Column(String(50))
    user_agent = Column(Text)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    admin_id = Column(UUID(as_uuid=True), ForeignKey("users.id"))
    action = Column(String(100), nullable=False)
    entity_type = Column(String(50))
    entity_id = Column(UUID(as_uuid=True))
    old_values = Column(JSONB)
    new_values = Column(JSONB)
    ip_address = Column(INET)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)


class UserAuditLog(Base):
    """Trader-facing activity (login, logout, orders) for admin review — separate from admin AuditLog."""

    __tablename__ = "user_audit_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    action_type = Column(String(80), nullable=False)
    ip_address = Column(String(64))
    device_info = Column(Text)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)

    user = relationship("User", foreign_keys=[user_id], lazy="noload")


class Employee(Base):
    __tablename__ = "employees"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), unique=True)
    role = Column(String(30), nullable=False)
    is_active = Column(Boolean, default=True)
    extra_permissions = Column(JSONB, default=list, nullable=True)
    created_at = Column(DateTime(timezone=True), default=datetime.utcnow)

    user = relationship("User", lazy="selectin")
