"""Phase 12: split gateway trading_service.py (1242 lines) into a package
(_helpers / orders / positions) with a propagating-module __init__ so
`trading_service.X` call sites and test monkeypatches keep working."""
import os
SVC = "backend/services/gateway/src/services"
SRC = f"{SVC}/trading_service.py"
PKG = f"{SVC}/trading_service"
lines = open(SRC, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

os.makedirs(PKG, exist_ok=True)

# Import block (1-31); fix `from . import wallet_service` -> `from ..`
imports = sl(1, 31).replace("from . import wallet_service",
                            "from .. import wallet_service")

# ---- _helpers.py : imports + 9 helpers + _reject_if_maintenance + const
helpers = (imports + "\n\n"
           + sl(34, 170) + "\n\n"
           + "# ─── Maintenance guard ───────────────────────────────────────────────────\n"
           + sl(689, 695) + "\n\n"
           + "CLOSED_POSITIONS_LIST_CAP = 500\n")
open(f"{PKG}/_helpers.py", "w", encoding="utf-8").write(helpers)

SUB_HDR = (
    "from ._helpers import *  # noqa: F401,F403\n"
)

# ---- orders.py : place_order / list_orders / modify_order / cancel_order
place_order = sl(175, 652).replace("from ..engines.ib_engine import",
                                    "from ...engines.ib_engine import")
orders = ('"""Trading Service — order placement & lifecycle (split from trading_service.py)."""\n'
          + SUB_HDR
          + "from ._helpers import _get_settings, _reject_if_maintenance  # noqa: F401\n\n\n"
          + place_order + "\n\n"
          + sl(653, 688) + "\n\n"
          + sl(698, 723) + "\n\n"
          + sl(724, 740) + "\n")
open(f"{PKG}/orders.py", "w", encoding="utf-8").write(orders)

# ---- positions.py : list_positions / modify_position / close_position
positions = ('"""Trading Service — position management & close (split from trading_service.py)."""\n'
             + SUB_HDR
             + "from ._helpers import _get_settings  # noqa: F401\n\n\n"
             + sl(748, 829) + "\n\n"
             + sl(830, 933) + "\n\n"
             + sl(934, 1242) + "\n")
open(f"{PKG}/positions.py", "w", encoding="utf-8").write(positions)

# ---- __init__.py : re-exports + propagating module shim
init = '''"""Trading Service — Order placement, position management, margin calculations.

Split into a package (_helpers / orders / positions) for navigability. This
__init__ re-exports the full public API so existing `trading_service.X` call
sites keep working, and installs a propagating module so monkeypatching
`trading_service.<name>` (tests patch validate_account / price_cache) reaches
the submodule that actually resolves that name.
"""
import sys as _sys
import types as _types

from ._helpers import *  # noqa: F401,F403
from .orders import *  # noqa: F401,F403
from .positions import *  # noqa: F401,F403
# underscore-prefixed names are not covered by `import *`
from ._helpers import _get_settings, _reject_if_maintenance  # noqa: F401


class _PropagatingModule(_types.ModuleType):
    """A set on the package (e.g. a test's `trading_service.validate_account = ...`)
    fans out to every submodule that already binds that name, so the function
    doing the lookup sees the patched value."""
    _subs = ("_helpers", "orders", "positions")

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
print("Phase 12 done -> trading_service/ package (_helpers + orders + positions + __init__)")
print("removed original trading_service.py")
