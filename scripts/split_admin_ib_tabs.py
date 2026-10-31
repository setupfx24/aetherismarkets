"""Phase 25: extract admin IB page's nested-ternary tab bodies into
ApplicationsTab / ActiveTab / PayoutsTab / TreeTab components. The loading
spinner branch stays inline. JSX moved verbatim."""
BASE = "src/app/(admin)/business/ib"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

TYPES = {
    "applications": "IBApplication[]",
    "setApproveModal": "Dispatch<SetStateAction<IBApplication | null>>",
    "setRejectModal": "Dispatch<SetStateAction<IBApplication | null>>",
    "agents": "IBAgent[]",
    "router": "ReturnType<typeof useRouter>",
    "setCommissionPlan": "Dispatch<SetStateAction<string>>",
    "setCustomPerLot": "Dispatch<SetStateAction<string>>",
    "setEditCommissionModal": "Dispatch<SetStateAction<IBAgent | null>>",
    "setRejectAgentModal": "Dispatch<SetStateAction<IBAgent | null>>",
    "fetchData": "() => void | Promise<void>",
    "payoutBusy": "string | null",
    "payouts": "PendingPayout[]",
    "setPayoutBusy": "Dispatch<SetStateAction<string | null>>",
    "setRejectPayoutModal": "Dispatch<SetStateAction<PendingPayout | null>>",
    "setRejectPayoutReason": "Dispatch<SetStateAction<string>>",
    "expandedNodes": "Set<string>",
    "ibReferrals": "ReferralUser[]",
    "ibTree": "IBTreeNode[]",
    "referralsLoading": "boolean",
    "selectIB": "(node: IBTreeNode) => void",
    "selectedIB": "IBTreeNode | null",
    "setTransferModal": "Dispatch<SetStateAction<{ userId: string; userName: string; currentIbId?: string } | null>>",
    "setTransferTargetIb": "Dispatch<SetStateAction<string>>",
    "toggleNode": "(id: string) => void",
    "treeLoading": "boolean",
    "unassignedLoading": "boolean",
    "unassignedUsers": "UnassignedUser[]",
}
TABS = {
    "ApplicationsTab": {"props": ["applications","setApproveModal","setRejectModal"],
                        "jsx": (371, 409), "sep": (410, 410)},
    "ActiveTab": {"props": ["agents","router","setCommissionPlan","setCustomPerLot","setEditCommissionModal","setRejectAgentModal"],
                  "jsx": (411, 466), "sep": (467, 467)},
    "PayoutsTab": {"props": ["fetchData","payoutBusy","payouts","setPayoutBusy","setRejectPayoutModal","setRejectPayoutReason"],
                   "jsx": (468, 532), "sep": (533, 533)},
    "TreeTab": {"props": ["expandedNodes","ibReferrals","ibTree","referralsLoading","selectIB","selectedIB",
                          "setTransferModal","setTransferTargetIb","toggleNode","treeLoading","unassignedLoading","unassignedUsers"],
                "jsx": (534, 667), "sep": None},
}

HDR = """'use client';

import type { Dispatch, SetStateAction } from 'react';
import { useRouter } from 'next/navigation';
import { adminApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import toast from 'react-hot-toast';
import {
  Loader2, CheckCircle, XCircle, Users, Edit, GitBranch, ArrowRightLeft, UserX,
} from 'lucide-react';
import {
  IBApplication, IBAgent, PendingPayout, IBTreeNode, ReferralUser, UnassignedUser,
  formatMoney,
} from './_shared';
import { IBTreeNodeRow } from './_components';
"""

for name, spec in TABS.items():
    props = spec["props"]
    iface = f"interface {name}Props {{\n" + "".join(f"  {p}: {TYPES[p]};\n" for p in props) + "}\n"
    destr = "  const {\n" + "".join(f"    {p},\n" for p in props) + "  } = p;\n"
    a, b = spec["jsx"]
    fn = f"export function {name}(p: {name}Props) {{\n{destr}  return (\n{sl(a, b)}  );\n}}\n"
    open(f"{BASE}/{name}.tsx", "w", encoding="utf-8").write(HDR + "\n" + iface + "\n" + fn)

def el(name, props):
    attrs = "".join(f"                {p}={{{p}}}\n" for p in props)
    return f"              <{name}\n{attrs}              />\n"

page = (sl(1, 370)   # loading branch + `) : tab === 'applications' ? (`
        + el("ApplicationsTab", TABS["ApplicationsTab"]["props"])
        + sl(410, 410)   # ) : tab === 'active' ? (
        + el("ActiveTab", TABS["ActiveTab"]["props"])
        + sl(467, 467)   # ) : tab === 'payouts' ? (
        + el("PayoutsTab", TABS["PayoutsTab"]["props"])
        + sl(533, 533)   # ) : (
        + el("TreeTab", TABS["TreeTab"]["props"])
        + sl(668, len(lines)))   # )} + rest

tab_imports = "".join(f"import {{ {n} }} from './{n}';\n" for n in TABS)
page = page.replace(
    "import { IBTreeNodeRow } from './_components';\n",
    "import { IBTreeNodeRow } from './_components';\n" + tab_imports)

open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 25 done -> 4 IB tab components + slim IB page")
