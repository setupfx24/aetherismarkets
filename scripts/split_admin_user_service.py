"""Phase 14: split admin user_service.py (1059) into a package
(_helpers / reads / funds / lifecycle). Propagating shim (tests touch
user_service._assert_can_target); login_as_user lives in lifecycle.py."""
import os
SVC = "backend/services/admin/services"
SRC = f"{SVC}/user_service.py"
PKG = f"{SVC}/user_service"
lines = open(SRC, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])
os.makedirs(PKG, exist_ok=True)

# ---- _helpers.py : imports + module globals + 3 helpers (1-108, contiguous)
open(f"{PKG}/_helpers.py", "w", encoding="utf-8").write(sl(1, 108) + "\n")

def sub(doc, extra_underscore, a, b):
    hdr = (f'"""{doc}"""\n'
           "from ._helpers import *  # noqa: F401,F403\n"
           f"from ._helpers import {extra_underscore}  # noqa: F401\n\n\n")
    return hdr + sl(a, b) + "\n"

# ---- reads.py : list_users, get_user_detail (109-281)
open(f"{PKG}/reads.py", "w", encoding="utf-8").write(
    sub("Admin Users — listing & detail (split).",
        "_user_to_out, _account_to_out, _presence_logger, _redis_db0", 109, 281))

# ---- funds.py : add_fund, deduct_fund, give_credit, take_credit (282-599)
open(f"{PKG}/funds.py", "w", encoding="utf-8").write(
    sub("Admin Users — fund & credit operations (split).",
        "_assert_can_target", 282, 599))

# ---- lifecycle.py : ban/unban/block/kill/login-as/delete/restore/… (600-1059)
open(f"{PKG}/lifecycle.py", "w", encoding="utf-8").write(
    sub("Admin Users — ban, kill-switch, login-as, delete/restore (split).",
        "_assert_can_target, _redis_db0", 600, 1059))

# ---- __init__.py : re-exports + propagating shim
init = '''"""Admin User Service — user listing, detail, fund/credit ops, ban, kill switch, login-as.

Split into a package (_helpers / reads / funds / lifecycle) for navigability;
this __init__ re-exports the full public API so `user_service.X` call sites keep
working, and installs a propagating module so a test's
`user_service.<name> = ...` reaches the submodule that resolves it.
"""
import sys as _sys
import types as _types

from ._helpers import *  # noqa: F401,F403
from .reads import *  # noqa: F401,F403
from .funds import *  # noqa: F401,F403
from .lifecycle import *  # noqa: F401,F403
# underscore-prefixed names are not covered by `import *`
from ._helpers import (  # noqa: F401
    _assert_can_target, _user_to_out, _account_to_out,
    _redis_db0, _presence_logger, _PRIVILEGED_ROLES,
)


class _PropagatingModule(_types.ModuleType):
    _subs = ("_helpers", "reads", "funds", "lifecycle")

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
print("Phase 14 done -> user_service/ package; removed original")
