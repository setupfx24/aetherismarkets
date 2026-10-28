"""Phase 17: extract admin IB page types + formatMoney + the standalone
IBTreeNodeRow component. The deeply-nested-ternary tab body stays in IBPage
(too coupled to extract safely without browser E2E). Verbatim relocation."""
import re
BASE = "src/app/(admin)/business/ib"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

# ---- _shared.tsx : 8 types + formatMoney (pure)
open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(
    "// Shared admin-IB types and helpers.\n\n" + exp(sl(10, 95)))

# ---- _components.tsx : IBTreeNodeRow
comp_hdr = ("'use client';\n\n"
            "import { cn } from '@/lib/utils';\n"
            "import { ChevronRight, ChevronDown, GitBranch } from 'lucide-react';\n"
            "import { IBTreeNode } from './_shared';\n\n")
open(f"{BASE}/_components.tsx", "w", encoding="utf-8").write(
    comp_hdr + re.sub(r'^function IBTreeNodeRow\(', 'export function IBTreeNodeRow(', sl(1155, 1240), flags=re.M))

# ---- page.tsx
new_imports = (
"import {\n"
"  IBApplication, IBAgent, CommissionPlan, IBTreeNode, ReferralUser, UnassignedUser, Tab, PendingPayout,\n"
"  formatMoney,\n"
"} from './_shared';\n"
"import { IBTreeNodeRow } from './_components';\n"
)
page = sl(1, 9) + "\n" + new_imports + "\n" + sl(96, 1152)
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 17 done -> _shared + _components + slim IB page")
