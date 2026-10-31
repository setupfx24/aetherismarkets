"""Phase 24: extract admin/deposits' 3-way-ternary table bodies into
DepositsTable / WithdrawalsTable / HistoryTable components. JSX moved verbatim."""
BASE = "src/app/(admin)/deposits"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

TYPES = {
    "deposits": "Deposit[]",
    "error": "string | null",
    "fetchDeposits": "() => void | Promise<void>",
    "methodFilter": "'all' | 'local_banking' | 'manual' | 'razorpay' | 'wallet_connect'",
    "setActionModal": "Dispatch<SetStateAction<ActionModal | null>>",
    "setLinkMessage": "Dispatch<SetStateAction<string>>",
    "setLinkModal": "Dispatch<SetStateAction<{ id: string; userName: string; amount: number } | null>>",
    "setLinkUrl": "Dispatch<SetStateAction<string>>",
    "withdrawals": "Withdrawal[]",
    "transactions": "TransactionRecord[]",
}
TABS = {
    "DepositsTable": {
        "props": ["deposits","error","fetchDeposits","methodFilter","setActionModal","setLinkMessage","setLinkModal","setLinkUrl"],
        "jsx": (382, 546), "opener": 381, "closer": 547},
    "WithdrawalsTable": {
        "props": ["setActionModal","withdrawals"], "jsx": (548, 723), "opener": 547, "closer": 724},
    "HistoryTable": {
        "props": ["transactions"], "jsx": (725, 785), "opener": 724, "closer": 786},
}

HDR = """'use client';

import type { Dispatch, SetStateAction } from 'react';
import { cn } from '@/lib/utils';
import { adminApi, getAdminApiBase } from '@/lib/api';
import toast from 'react-hot-toast';
import {
  Deposit, Withdrawal, TransactionRecord, ActionModal,
  statusBadge, statusLabel, formatMoney, formatDate, withdrawalPayoutSummary,
} from './_shared';
import { AuthImage } from './_components';
"""

for name, spec in TABS.items():
    props = spec["props"]
    iface = f"interface {name}Props {{\n" + "".join(f"  {p}: {TYPES[p]};\n" for p in props) + "}\n"
    destr = "  const {\n" + "".join(f"    {p},\n" for p in props) + "  } = p;\n"
    a, b = spec["jsx"]
    fn = f"export function {name}(p: {name}Props) {{\n{destr}  return (\n{sl(a, b)}  );\n}}\n"
    open(f"{BASE}/{name}.tsx", "w", encoding="utf-8").write(HDR + "\n" + iface + "\n" + fn)

def el(name, props):
    attrs = "".join(f"                    {p}={{{p}}}\n" for p in props)
    return f"                  <{name}\n{attrs}                  />\n"

page = (sl(1, 381)                                   # through `activeTab === 'deposits' ? (`
        + el("DepositsTable", TABS["DepositsTable"]["props"])
        + sl(547, 547)                               # `) : activeTab === 'withdrawals' ? (`
        + el("WithdrawalsTable", TABS["WithdrawalsTable"]["props"])
        + sl(724, 724)                               # `) : activeTab === 'history' ? (`
        + el("HistoryTable", TABS["HistoryTable"]["props"])
        + sl(786, len(lines)))                       # `) : null}` + rest

tab_imports = "".join(f"import {{ {n} }} from './{n}';\n" for n in TABS)
page = page.replace(
    "import { AuthImage } from './_components';\n",
    "import { AuthImage } from './_components';\n" + tab_imports)

open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 24 done -> 3 table components + slim deposits page")
