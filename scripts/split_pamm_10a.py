"""Phase 10a: extract PAMM page types + presentational components. Verbatim."""
import re
BASE = "src/app/pamm"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

# ---- _shared.tsx : 8 interfaces + Tab type (pure)
shared = "// Shared PAMM types. Pure module.\n\n" + exp(sl(19, 114))
open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(shared)

# ---- _components.tsx : TypeBadge, PnlText, Spinner, TradeRow
comp_hdr = ("'use client';\n\n"
            "import { clsx } from 'clsx';\n"
            "import { formatNumber as fmt } from '@/lib/formatters';\n\n")
comp = comp_hdr + exp(sl(120, 171))
open(f"{BASE}/_components.tsx", "w", encoding="utf-8").write(comp)

# ---- rewrite page.tsx
new_imports = (
"import {\n"
"  MammPammAccount, MyAllocation, AllocationSummary, MasterInvestor,\n"
"  MonthlyRow, MasterPerformance, MyProvider, TradingAccount, Tab,\n"
"} from './_shared';\n"
"import { TypeBadge, PnlText, Spinner, TradeRow } from './_components';\n"
)
page = sl(1, 16) + "\n" + new_imports + "\n" + sl(175, len(lines))
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 10a done")
