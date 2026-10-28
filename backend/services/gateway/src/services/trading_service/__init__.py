"""Trading Service — Order placement, position management, margin calculations.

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
