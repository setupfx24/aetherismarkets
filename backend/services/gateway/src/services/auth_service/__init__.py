"""auth_service — package form (split from a single large module).
Public API unchanged. _helpers holds shared machinery + constants."""

from ._helpers import (  # noqa: F401
    _allowed_origins, assert_same_origin, assert_same_origin_or_tenant, _request_appears_secure, _cookie_secure_flag, _cookie_samesite, _cookie_domain, attach_auth_cookies, clear_auth_cookies, _send_welcome_email, _send_login_notification_email, generate_account_number, _consume_referral, apply_tenant_attribution, _include_json_access_token, issue_auth_json_response, _enforce_2fa, _is_impersonation_handoff, _email_key, _reset_link_base, revoke_user_credentials, attach_refresh_cookie, AuthServiceError, IMPERSONATION_HANDOFF_MAX_AGE_S,
)
from .registration import register_user, _ensure_shared_demo_user, _ensure_demo_trading_account, demo_login, google_oauth  # noqa: F401
from .login import login_user, refresh_token, bootstrap_session, get_me, logout_user  # noqa: F401
from .password import forgot_password, reset_password, change_password, rotate_credentials_after_email_change  # noqa: F401
from .twofa import setup_2fa, verify_2fa, consume_2fa_backup_code, regenerate_2fa_backup_codes  # noqa: F401
from packages.common.src.rate_limit import rate_limit_http, client_ip_for_inet  # noqa: F401
# Shared collaborators the test-suite saves-then-stubs — expose them on the
# package so `auth_service.get_settings` etc. read cleanly (and, via the
# propagating module below, a stub set here reaches the submodules).
from packages.common.src.config import get_settings  # noqa: F401
from packages.common.src.redis_client import redis_client  # noqa: F401
from packages.common.src.auth import hash_password, hash_token  # noqa: F401
from packages.common.src.user_credentials import dummy_password_check  # noqa: F401

from . import _helpers  # noqa: F401
from . import registration  # noqa: F401
from . import login  # noqa: F401
from . import password  # noqa: F401
from . import twofa  # noqa: F401

# ── Monkeypatch back-compat ────────────────────────────────────────────────
# The old auth_service was one module, so tests patch `auth_service.X = stub`
# and every function picked it up. Now that the flows live in submodules, each
# resolves X in its own namespace. Make the package propagate an attribute set
# to every submodule that holds that name, so existing patch-based tests work
# unchanged (set + restore both propagate).
import sys as _sys       # noqa: E402
import types as _types   # noqa: E402

class _PropagatingModule(_types.ModuleType):
    _subs = ("_helpers", "registration", "login", "password", "twofa")

    def __setattr__(self, name, value):
        super().__setattr__(name, value)
        if not name.startswith("__"):
            for s in self._subs:
                sub = self.__dict__.get(s)
                if sub is not None and hasattr(sub, name):
                    setattr(sub, name, value)

_sys.modules[__name__].__class__ = _PropagatingModule
