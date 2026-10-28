"""Admin Deposit Service — pending/approve/reject deposits & withdrawals, uploads, razorpay.

Split into a package (_helpers / reads / approvals / downloads) for
navigability; this __init__ re-exports the full public API so
`deposit_service.X` call sites keep working, and installs a propagating module
so any test's `deposit_service.<name> = ...` reaches the resolving submodule.
"""
import sys as _sys
import types as _types

from ._helpers import *  # noqa: F401,F403
from .reads import *  # noqa: F401,F403
from .approvals import *  # noqa: F401,F403
from .downloads import *  # noqa: F401,F403
# underscore-prefixed names are not covered by `import *`
from ._helpers import (  # noqa: F401
    _esc, _normalize_payout_ref, _deposit_to_out, _withdrawal_to_out,
    _cpa_min_deposit, _approvable_deposit_status,
    _uploads_root, _safe_upload_path, _serve,
)


class _PropagatingModule(_types.ModuleType):
    _subs = ("_helpers", "reads", "approvals", "downloads")

    def __setattr__(self, name, value):
        super().__setattr__(name, value)
        if not name.startswith("__"):
            for s in self._subs:
                sub = _sys.modules.get(f"{__name__}.{s}")
                if sub is not None and hasattr(sub, name):
                    setattr(sub, name, value)


_sys.modules[__name__].__class__ = _PropagatingModule
