"""Phase 20: extract admin users page types/consts/helpers + Modal/TableSkeleton.
UsersPage (table + fund/ban/delete modals) stays in the container."""
import re
BASE = "src/app/(admin)/users"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

# ---- _shared.tsx : types + consts + pure helpers
open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(
    "// Shared admin-users types, constants and helpers.\n\n"
    + exp(sl(34, 95)) + "\n" + exp(sl(137, 147)))

# ---- _components.tsx : Modal + TableSkeleton
comp_hdr = ("'use client';\n\n"
            "import React from 'react';\n"
            "import { X } from 'lucide-react';\n\n")
open(f"{BASE}/_components.tsx", "w", encoding="utf-8").write(comp_hdr + exp(sl(96, 136)))

# ---- page.tsx
new_imports = (
"import {\n"
"  User, UsersResponse, SortKey, SortDir, FundAction, ModalType,\n"
"  MAIN_WALLET_ID, FUND_LABELS, COLUMNS, formatMoney, statusBadge, kycBadge,\n"
"} from './_shared';\n"
"import { Modal, TableSkeleton } from './_components';\n"
)
page = sl(1, 33) + "\n" + new_imports + "\n" + sl(148, len(lines))
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 20 done -> _shared + _components + slim users page")
