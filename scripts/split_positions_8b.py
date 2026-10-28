"""Phase 8b: extract PositionsPanel's three inline tab JSX blocks
({activeTab === 'open'/'pending'/'history' && (...)}) into co-located
components. JSX moved verbatim; closed-over bindings passed as typed props."""
BASE = "src/components/trading"
SUB = f"{BASE}/positions"
PAGE = f"{BASE}/PositionsPanel.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

TYPES = {
    "accountLabel": "(accountId: string) => string",
    "activeAccount": "TradingAccount | null",
    "aiPositionIds": "Set<string>",
    "getDigits": "(symbol: string) => number",
    "instruments": "InstrumentInfo[]",
    "isTerminal": "boolean",
    "positions": "Position[]",
    "saveSltpEdit": "() => void | Promise<void>",
    "setCloseModal": "Dispatch<SetStateAction<CloseModal>>",
    "setSharePosition": "Dispatch<SetStateAction<Position | null>>",
    "setShareScope": "Dispatch<SetStateAction<'open' | 'history' | null>>",
    "setSltpEdit": "Dispatch<SetStateAction<SltpEdit>>",
    "sltpEdit": "SltpEdit",
    "sltpSaving": "boolean",
    "tbodyRowClass": "string",
    "td": "string",
    "tdNum": "string",
    "terminalOpenCardView": "boolean",
    "th": "string",
    "thNum": "string",
    "theadRowClass": "string",
    "pendingOrders": "PendingOrder[]",
    "refreshPositions": "() => Promise<void>",
    "historyLoading": "boolean",
    "historyTrades": "ClosedTrade[]",
}

TABS = {
    "OpenPositionsTab": {
        "props": ["accountLabel","activeAccount","aiPositionIds","getDigits","instruments","isTerminal",
                  "positions","saveSltpEdit","setCloseModal","setSharePosition","setShareScope","setSltpEdit",
                  "sltpEdit","sltpSaving","tbodyRowClass","td","tdNum","terminalOpenCardView","th","thNum","theadRowClass"],
        "jsx": (738, 1105),
    },
    "PendingOrdersTab": {
        "props": ["accountLabel","getDigits","pendingOrders","refreshPositions","tbodyRowClass","td","th","theadRowClass"],
        "jsx": (1109, 1227),
    },
    "TradeHistoryTab": {
        "props": ["getDigits","historyLoading","historyTrades","positions","setSharePosition","setShareScope",
                  "tbodyRowClass","td","th","theadRowClass"],
        "jsx": (1231, 1428),
    },
}

HDR = """'use client';

import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import api from '@/lib/api/client';
import type { Dispatch, SetStateAction } from 'react';
import { grossPnl } from '@/lib/pnl';
import { tradeTypeChip } from '@/lib/closeReason';
import {
  type Position, type InstrumentInfo, type PendingOrder, type TradingAccount,
} from '@/stores/tradingStore';
import {
  RefreshCw, Download, Pencil, Check, X, Plus, ChevronRight,
  TrendingUp, TrendingDown, Layers, LayoutGrid, LayoutList, ArrowRight, Share2,
} from 'lucide-react';
import AnimatedPrice from '@/components/ui/AnimatedPrice';
import {
  ClosedTrade, CloseModal, SltpEdit, closeReasonBadge,
  estimatePositionMargin, partitionCloneLots, snapLotsForCloseFraction, formatLotsInput,
} from './_shared';
import { AiBadge, TerminalPositionStaticCard } from './_components';
"""

for name, spec in TABS.items():
    props = spec["props"]
    iface = f"interface {name}Props {{\n" + "".join(f"  {p}: {TYPES[p]};\n" for p in props) + "}\n"
    destr = "  const {\n" + "".join(f"    {p},\n" for p in props) + "  } = p;\n"
    a, b = spec["jsx"]
    fn = f"export function {name}(p: {name}Props) {{\n{destr}  return (\n{sl(a, b)}  );\n}}\n"
    open(f"{SUB}/{name}.tsx", "w", encoding="utf-8").write(HDR + "\n" + iface + "\n" + fn)

def el(name, props):
    attrs = "".join(f"                {p}={{{p}}}\n" for p in props)
    return f"              <{name}\n{attrs}              />\n"

page = (sl(1, 737)
        + el("OpenPositionsTab", TABS["OpenPositionsTab"]["props"])
        + sl(1106, 1108)
        + el("PendingOrdersTab", TABS["PendingOrdersTab"]["props"])
        + sl(1228, 1230)
        + el("TradeHistoryTab", TABS["TradeHistoryTab"]["props"])
        + sl(1429, len(lines)))

tab_imports = (
"import { OpenPositionsTab } from './positions/OpenPositionsTab';\n"
"import { PendingOrdersTab } from './positions/PendingOrdersTab';\n"
"import { TradeHistoryTab } from './positions/TradeHistoryTab';\n")
page = page.replace(
    "import { AiBadge, TerminalPositionStaticCard } from './positions/_components';\n",
    "import { AiBadge, TerminalPositionStaticCard } from './positions/_components';\n" + tab_imports)

open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 8b done -> 3 tab files + slim PositionsPanel.tsx")
