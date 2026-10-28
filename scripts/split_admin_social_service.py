"""Phase 16: split admin social_service.py (759) into a package
(_helpers / pamm / masters). Propagating shim (tests patch lock_account etc.)."""
import os
SVC = "backend/services/admin/services"
SRC = f"{SVC}/social_service.py"
PKG = f"{SVC}/social_service"
lines = open(SRC, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])
os.makedirs(PKG, exist_ok=True)

# ---- _helpers.py : imports + _generate_pool_account_number
open(f"{PKG}/_helpers.py", "w", encoding="utf-8").write(sl(1, 17) + "\n\n" + sl(19, 22) + "\n")

# ---- pamm.py : pamm_analytics, distribute_pamm_profit (23-271)
open(f"{PKG}/pamm.py", "w", encoding="utf-8").write(
    '"""Admin Social — PAMM analytics & profit distribution (split)."""\n'
    "from ._helpers import *  # noqa: F401,F403\n\n\n" + sl(23, 271) + "\n")

# ---- masters.py : master requests + masters CRUD (272-759)
open(f"{PKG}/masters.py", "w", encoding="utf-8").write(
    '"""Admin Social — master requests & masters CRUD (split)."""\n'
    "from ._helpers import *  # noqa: F401,F403\n"
    "from ._helpers import _generate_pool_account_number  # noqa: F401\n\n\n" + sl(272, 759) + "\n")

init = '''"""Admin Social Trading Service — master requests, masters CRUD, PAMM.

Split into a package (_helpers / pamm / masters) for navigability; this
__init__ re-exports the full public API so `social_service.X` call sites keep
working, and installs a propagating module so tests' `social_service.<name> = ...`
(lock_account, lock_user, write_audit_log, credit_admin_fee) reach the submodules.
"""
import sys as _sys
import types as _types

from ._helpers import *  # noqa: F401,F403
from .pamm import *  # noqa: F401,F403
from .masters import *  # noqa: F401,F403
from ._helpers import _generate_pool_account_number  # noqa: F401


class _PropagatingModule(_types.ModuleType):
    _subs = ("_helpers", "pamm", "masters")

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
print("Phase 16 done -> social_service/ package; removed original")
