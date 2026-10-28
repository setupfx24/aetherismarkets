"""Phase 10b: extract PAMM's four inline tab blocks into components."""
BASE = "src/app/pamm"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

TYPES = {
    "accounts": "MammPammAccount[]",
    "browseError": "string | null",
    "browseLoading": "boolean",
    "fetchBrowse": "() => void | Promise<void>",
    "openInvest": "(a: MammPammAccount) => void",
    "allocLoading": "boolean",
    "allocTrades": "Record<string, { open_trades: any[]; closed_trades: any[]; your_ratio_pct: number }>",
    "allocations": "MyAllocation[]",
    "expandedAlloc": "string | null",
    "openRefill": "(a: MyAllocation) => void",
    "setActiveTab": "Dispatch<SetStateAction<Tab>>",
    "setWithdrawTarget": "Dispatch<SetStateAction<MyAllocation | null>>",
    "summary": "AllocationSummary | null",
    "toggleAllocTrades": "(alloc: MyAllocation) => void | Promise<void>",
    "tradesLoading": "string | null",
    "applyDesc": "string",
    "applyFee": "string",
    "applyMaxInv": "string",
    "applyMgmtFee": "string",
    "applyMinInv": "string",
    "applyType": "'pamm'",
    "applying": "boolean",
    "liveAccounts": "TradingAccount[]",
    "myProvider": "MyProvider | null",
    "performance": "MasterPerformance | null",
    "providerChecked": "boolean",
    "setApplyDesc": "Dispatch<SetStateAction<string>>",
    "setApplyFee": "Dispatch<SetStateAction<string>>",
    "setApplyMaxInv": "Dispatch<SetStateAction<string>>",
    "setApplyMgmtFee": "Dispatch<SetStateAction<string>>",
    "setApplyMinInv": "Dispatch<SetStateAction<string>>",
    "submitApply": "() => void | Promise<void>",
    "dashLoading": "boolean",
    "investors": "MasterInvestor[]",
}

TABS = {
    "BrowseTab": {
        "props": ["accounts","browseError","browseLoading","fetchBrowse","openInvest"],
        "jsx": (544, 609), "opener": 543, "closer": 610,
    },
    "InvestmentsTab": {
        "props": ["allocLoading","allocTrades","allocations","expandedAlloc","openRefill","setActiveTab",
                  "setWithdrawTarget","summary","toggleAllocTrades","tradesLoading"],
        "jsx": (614, 758), "opener": 613, "closer": 759,
    },
    "ApplyTab": {
        "props": ["applyDesc","applyFee","applyMaxInv","applyMgmtFee","applyMinInv","applyType","applying",
                  "liveAccounts","myProvider","performance","providerChecked","setActiveTab","setApplyDesc",
                  "setApplyFee","setApplyMaxInv","setApplyMgmtFee","setApplyMinInv","submitApply"],
        "jsx": (763, 887), "opener": 762, "closer": 888,
    },
    "DashboardTab": {
        "props": ["dashLoading","investors","performance","setActiveTab"],
        "jsx": (892, 1021), "opener": 891, "closer": 1022,
    },
}

HDR = """'use client';

import type { Dispatch, SetStateAction } from 'react';
import { clsx } from 'clsx';
import { formatNumber as fmt } from '@/lib/formatters';
import {
  TrendingUp, Users, DollarSign, AlertCircle, BarChart2,
  Wallet, Clock, CheckCircle, Info,
} from 'lucide-react';
import {
  MammPammAccount, MyAllocation, AllocationSummary, MasterInvestor,
  MonthlyRow, MasterPerformance, MyProvider, TradingAccount, Tab,
} from './_shared';
import { TypeBadge, PnlText, Spinner, TradeRow } from './_components';
"""

for name, spec in TABS.items():
    props = spec["props"]
    iface = f"interface {name}Props {{\n" + "".join(f"  {p}: {TYPES[p]};\n" for p in props) + "}\n"
    destr = "  const {\n" + "".join(f"    {p},\n" for p in props) + "  } = p;\n"
    a, b = spec["jsx"]
    fn = f"export function {name}(p: {name}Props) {{\n{destr}  return (\n{sl(a, b)}  );\n}}\n"
    open(f"{BASE}/{name}.tsx", "w", encoding="utf-8").write(HDR + "\n" + iface + "\n" + fn)

def el(name, props):
    attrs = "".join(f"            {p}={{{p}}}\n" for p in props)
    return f"          <{name}\n{attrs}          />\n"

order = ["BrowseTab","InvestmentsTab","ApplyTab","DashboardTab"]
page = sl(1, TABS["BrowseTab"]["opener"])  # through browse opener
for i, name in enumerate(order):
    page += el(name, TABS[name]["props"])
    closer = TABS[name]["closer"]
    nxt = order[i+1]["opener"] if False else None
    if i + 1 < len(order):
        page += sl(closer, TABS[order[i+1]]["opener"])  # closer + gap + next opener
    else:
        page += sl(closer, len(lines))  # last closer + rest

tab_imports = "".join(f"import {{ {n} }} from './{n}';\n" for n in order)
page = page.replace(
    "import { TypeBadge, PnlText, Spinner, TradeRow } from './_components';\n",
    "import { TypeBadge, PnlText, Spinner, TradeRow } from './_components';\n" + tab_imports)

open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 10b done -> 4 tab files + slim page.tsx")
