"""Social Trading Service — package form (split 2026-10-27 from a
2770-line module). Public API is unchanged: callers still do
`from ..services import social_service` and `social_service.foo()`.
Each submodule owns one slice; _helpers holds shared private utils."""

# Re-export the private helpers explicitly — `import *` skips underscore
# names, but external callers (and tests) reference e.g.
# social_service._mask_email directly, so the package must expose them to
# stay a drop-in replacement for the old single module.
from ._helpers import (  # noqa: F401
    _live_open_pnl, _pool_value_with_floating, _mask_email, _display_name,
    _gen_investor_account_number, _calculate_live_return, _allocation_trade_counts,
    _status_value, _lock_user_allocation, _assert_only_copied_exposure,
    _close_allocation_copies, _unwind_copy_allocation,
    _OPEN_POSITION_STATES, MASTER_MIN_ACTIVE_DAYS, MASTER_MIN_VOLUME_USD,
    MASTER_MIN_TRADES, COPY_TRADE_NETWORK_SHARE, COPY_TRADE_LEVEL_PCT,
)
from .discovery import list_leaderboard, get_provider_detail, provider_activity  # noqa: F401
from .copy import start_copy, approve_follow_request, list_follow_requests, my_copies, stop_copy, withdraw_managed_account  # noqa: F401
from .masters import check_master_eligibility, apply_as_master, become_provider, distribute_copy_trade_platform_fee, my_provider_stats, follower_earnings, list_managed_accounts, invest_managed_account, get_my_followers, get_provider_followers, my_allocations, master_investors, master_performance, master_transactions  # noqa: F401
from .trades import pamm_master_trades, copy_allocation_trades, copy_trade_history  # noqa: F401

# Re-export the shared singletons the old module exposed at top level, so
# callers/tests that reach social_service.price_cache / .redis_client (e.g.
# to stub a tick) keep resolving to the exact same objects the submodules
# use internally.
from ._helpers import price_cache, redis_client  # noqa: F401

from . import _helpers  # noqa: F401
