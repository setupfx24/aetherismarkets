"""Phase 13: split admin trade_service.py (1115) into a package
(_helpers / positions / stealth). No monkeypatch coupling -> plain re-exports."""
import os
SVC = "backend/services/admin/services"
SRC = f"{SVC}/trade_service.py"
PKG = f"{SVC}/trade_service"
lines = open(SRC, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])
os.makedirs(PKG, exist_ok=True)

imports = sl(1, 31)  # all absolute — no relative-depth fix needed

# ---- _helpers.py : imports + redis globals + 3 private helpers
open(f"{PKG}/_helpers.py", "w", encoding="utf-8").write(imports + "\n\n" + sl(34, 81) + "\n")

# ---- positions.py : list/modify/close positions, orders, history (82-852)
positions = ('"""Admin Trades — positions, orders, history, modify, close (split)."""\n'
             "from ._helpers import *  # noqa: F401,F403\n"
             "from ._helpers import _get_live_price, _fresh_close_quote, _same_minute  # noqa: F401\n\n\n"
             + sl(82, 852) + "\n")
open(f"{PKG}/positions.py", "w", encoding="utf-8").write(positions)

# ---- stealth.py : instruments + stealth trade creation (853-1115)
stealth = ('"""Admin Trades — instruments + stealth trade creation (split)."""\n'
           "from ._helpers import *  # noqa: F401,F403\n"
           "from ._helpers import _get_live_price  # noqa: F401\n\n\n"
           + sl(853, 1115) + "\n")
open(f"{PKG}/stealth.py", "w", encoding="utf-8").write(stealth)

# ---- __init__.py : re-export the public API (no shim — nothing monkeypatches it)
init = '''"""Admin Trades Service — positions, orders, history, modify, close, create stealth trade.

Split into a package (_helpers / positions / stealth) for navigability; this
__init__ re-exports the full public API so `trade_service.X` call sites keep
working, and installs a propagating module so a test's
`trade_service._get_live_price = ...` reaches the submodule that resolves it.
"""
import sys as _sys
import types as _types

from ._helpers import *  # noqa: F401,F403
from .positions import *  # noqa: F401,F403
from .stealth import *  # noqa: F401,F403
# underscore-prefixed names are not covered by `import *`
from ._helpers import _get_live_price, _fresh_close_quote, _same_minute  # noqa: F401


class _PropagatingModule(_types.ModuleType):
    _subs = ("_helpers", "positions", "stealth")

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
print("Phase 13 done -> trade_service/ package; removed original")
