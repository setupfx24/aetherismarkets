"""Phase 9b: move the nested Pagination component to _components and extract
the three inline {activeTab === ...} tab blocks into co-located components."""
BASE = "src/app/(admin)/trades"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

TYPES = {
    "bookFilter": "'all' | 'A' | 'B'",
    "bookFlipping": "string | null",
    "openCloseModal": "(pos: Position) => void",
    "openModifyModal": "(pos: Position) => void",
    "pnlFilter": "'all' | 'profit' | 'loss'",
    "posLoading": "boolean",
    "posPage": "number",
    "posPages": "number",
    "posTotal": "number",
    "positions": "Position[]",
    "pricesRef": "React.MutableRefObject<Record<string, Tick>>",
    "searchFilter": "string",
    "setBook": "(p: Position, target: 'A' | 'B') => void | Promise<void>",
    "setBookFilter": "Dispatch<SetStateAction<'all' | 'A' | 'B'>>",
    "setPosPage": "Dispatch<SetStateAction<number>>",
    "sideFilter": "'all' | 'buy' | 'sell'",
    "symbolFilter": "string",
    "orders": "PendingOrder[]",
    "ordersLoading": "boolean",
    "histLoading": "boolean",
    "histPage": "number",
    "histPages": "number",
    "histTotal": "number",
    "history": "ClosedTrade[]",
    "openEditHistory": "(t: ClosedTrade) => void",
    "setHistPage": "Dispatch<SetStateAction<number>>",
    "setSelectedTrade": "Dispatch<SetStateAction<ClosedTrade | null>>",
}

TABS = {
    "OpenPositionsTab": {
        "props": ["bookFilter","bookFlipping","openCloseModal","openModifyModal","pnlFilter","posLoading",
                  "posPage","posPages","posTotal","positions","pricesRef","searchFilter","setBook",
                  "setBookFilter","setPosPage","sideFilter","symbolFilter"],
        "jsx": (785, 956),
    },
    "PendingOrdersTab": {
        "props": ["orders","ordersLoading","searchFilter","sideFilter","symbolFilter"],
        "jsx": (961, 1000),
    },
    "TradeHistoryTab": {
        "props": ["histLoading","histPage","histPages","histTotal","history","openEditHistory","pnlFilter",
                  "searchFilter","setHistPage","setSelectedTrade","sideFilter","symbolFilter"],
        "jsx": (1005, 1092),
    },
}

HDR = """'use client';

import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { cn } from '@/lib/utils';
import { closeReasonInfo, CLOSE_REASON_CLASS } from '@/lib/closeReason';
import { Edit3, Loader2, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Position, PendingOrder, ClosedTrade, Tick, formatMoney, formatDate,
} from './_shared';
import { TableSkeleton, Pagination } from './_components';
"""

# ---- move Pagination (620-648) into _components.tsx
comp_path = f"{BASE}/_components.tsx"
comp = open(comp_path, encoding="utf-8").read()
comp = comp.replace("import { X } from 'lucide-react';",
                    "import { X, ChevronLeft, ChevronRight } from 'lucide-react';")
pagination_src = sl(620, 648).replace("  const Pagination =", "export const Pagination =", 1)
comp = comp.rstrip() + "\n\n" + pagination_src
open(comp_path, "w", encoding="utf-8").write(comp)

# ---- tab files
for name, spec in TABS.items():
    props = spec["props"]
    iface = f"interface {name}Props {{\n" + "".join(f"  {p}: {TYPES[p]};\n" for p in props) + "}\n"
    destr = "  const {\n" + "".join(f"    {p},\n" for p in props) + "  } = p;\n"
    a, b = spec["jsx"]
    fn = f"export function {name}(p: {name}Props) {{\n{destr}  return (\n{sl(a, b)}  );\n}}\n"
    open(f"{BASE}/{name}.tsx", "w", encoding="utf-8").write(HDR + "\n" + iface + "\n" + fn)

# ---- rewrite page.tsx (drop Pagination def + 3 tab blocks)
def el(name, props):
    attrs = "".join(f"              {p}={{{p}}}\n" for p in props)
    return f"            <{name}\n{attrs}            />\n"

page = (sl(1, 619)            # imports + hooks/handlers (before Pagination def)
        + sl(649, 783)        # return( + toolbar + shared blocks (before open opener)
        + sl(784, 784)        # {activeTab === 'open' && (
        + el("OpenPositionsTab", TABS["OpenPositionsTab"]["props"])
        + sl(957, 960)        # )} + pending opener
        + el("PendingOrdersTab", TABS["PendingOrdersTab"]["props"])
        + sl(1001, 1004)      # )} + history opener
        + el("TradeHistoryTab", TABS["TradeHistoryTab"]["props"])
        + sl(1093, len(lines)))

tab_imports = (
"import { OpenPositionsTab } from './OpenPositionsTab';\n"
"import { PendingOrdersTab } from './PendingOrdersTab';\n"
"import { TradeHistoryTab } from './TradeHistoryTab';\n")
page = page.replace(
    "import { Modal, TableSkeleton } from './_components';\n",
    "import { Modal, TableSkeleton } from './_components';\n" + tab_imports)

open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 9b done -> Pagination->_components + 3 tab files + slim page.tsx")
