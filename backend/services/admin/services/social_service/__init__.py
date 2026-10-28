"""Admin Social Trading Service — master requests, masters CRUD, PAMM.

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
