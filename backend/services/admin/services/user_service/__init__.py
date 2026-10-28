"""Admin User Service — user listing, detail, fund/credit ops, ban, kill switch, login-as.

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
