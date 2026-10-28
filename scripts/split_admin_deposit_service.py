"""Phase 15: split admin deposit_service.py (1054) into a package
(_helpers / reads / approvals / downloads). Helpers are scattered in the
original, so _helpers is assembled from several slices."""
import os
SVC = "backend/services/admin/services"
SRC = f"{SVC}/deposit_service.py"
PKG = f"{SVC}/deposit_service"
lines = open(SRC, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])
os.makedirs(PKG, exist_ok=True)

# ---- _helpers.py : imports (1-42) + scattered helper functions
helpers = (sl(1, 42) + "\n"
           + sl(43, 104) + "\n"       # _esc, _normalize_payout_ref, _deposit_to_out, _withdrawal_to_out
           + sl(320, 337) + "\n"      # _cpa_min_deposit, _approvable_deposit_status
           + sl(931, 969) + "\n")     # _uploads_root, _safe_upload_path, _serve
open(f"{PKG}/_helpers.py", "w", encoding="utf-8").write(helpers)

_U = ("_esc, _normalize_payout_ref, _deposit_to_out, _withdrawal_to_out, "
      "_cpa_min_deposit, _approvable_deposit_status, _uploads_root, _safe_upload_path, _serve")
def sub(doc, a, b):
    return (f'"""{doc}"""\n'
            "from ._helpers import *  # noqa: F401,F403\n"
            f"from ._helpers import ({_U})  # noqa: F401\n\n\n"
            + sl(a, b) + "\n")

open(f"{PKG}/reads.py", "w", encoding="utf-8").write(
    sub("Admin Deposits — listing & payment links (split).", 105, 319))
open(f"{PKG}/approvals.py", "w", encoding="utf-8").write(
    sub("Admin Deposits — approve/reject deposits & withdrawals, mark paid (split).", 338, 930))
open(f"{PKG}/downloads.py", "w", encoding="utf-8").write(
    sub("Admin Deposits — screenshot/QR downloads + razorpay approval (split).", 970, 1054))

init = '''"""Admin Deposit Service — pending/approve/reject deposits & withdrawals, uploads, razorpay.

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
'''
open(f"{PKG}/__init__.py", "w", encoding="utf-8").write(init)

os.remove(SRC)
print("Phase 15 done -> deposit_service/ package; removed original")
