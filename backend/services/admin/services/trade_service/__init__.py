"""Admin Trades Service — positions, orders, history, modify, close, create stealth trade.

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
