"""Phase 18: extract admin deposits page types/consts/helpers + the AuthImage
component. The 2-way-ternary table body stays in DepositsPage (too coupled to
extract safely without browser E2E). Verbatim relocation."""
import re
BASE = "src/app/(admin)/deposits"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

# ---- _shared.tsx : types + TABS/STATUS_FILTERS + pure helpers + PAGE_SIZE
shared = ("// Shared admin-deposits types, constants and helpers.\n"
          "import { ArrowDownCircle, ArrowUpCircle, History } from 'lucide-react';\n\n"
          + exp(sl(21, 156)) + "\n" + exp(sl(201, 219)))
open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(shared)

# ---- _components.tsx : AuthImage (token-authenticated <img> fetch)
comp_hdr = ("'use client';\n\n"
            "import { useEffect, useState } from 'react';\n"
            "import { cn } from '@/lib/utils';\n"
            "import { X } from 'lucide-react';\n\n")
open(f"{BASE}/_components.tsx", "w", encoding="utf-8").write(
    comp_hdr + re.sub(r'^function AuthImage\(', 'export function AuthImage(', sl(157, 200), flags=re.M))

# ---- page.tsx
new_imports = (
"import {\n"
"  TabId, StatusFilter, Deposit, WithdrawalBankDetails, Withdrawal,\n"
"  TransactionRecord, ActionModal, TABS, STATUS_FILTERS,\n"
"  statusBadge, statusLabel, formatMoney, formatDate, withdrawalPayoutSummary, PAGE_SIZE,\n"
"} from './_shared';\n"
"import { AuthImage } from './_components';\n"
)
page = sl(1, 20) + "\n" + new_imports + "\n" + sl(221, len(lines))
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 18 done -> _shared + _components + slim deposits page")
