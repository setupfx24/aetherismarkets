"""Phase 23: extract PositionsPanel's closed-trade history cluster into a
useClosedHistory() hook (read-only — loads /portfolio/trades, polls while the
History tab is open, refreshes on trade:closed events + account switch + open-
count drop). Takes activeAccountId / activeTab / openPositionsCount."""
import os
BASE = "src/components/trading"
PAGE = f"{BASE}/PositionsPanel.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

# positions.length -> openPositionsCount inside the open-count-drop effect
count_effect = sl(207, 217).replace("positions.length", "openPositionsCount")

hook = (
"import { useState, useEffect, useCallback, useRef } from 'react';\n"
"import api from '@/lib/api/client';\n"
"import type { ClosedTrade, TabId } from './_shared';\n"
"\n"
"/**\n"
" * Closed-trade history read model for the positions panel. Owns the history\n"
" * list + server total + loading flag, and keeps them fresh: load when the\n"
" * History tab opens, poll every 4s while it's visible, react to `trade:closed`\n"
" * events, clear + refetch on account switch, and reload when an open position\n"
" * disappears (a close the event bus didn't cover, e.g. copy-trade closes).\n"
" */\n"
"export function useClosedHistory({ activeAccountId, activeTab, openPositionsCount }: {\n"
"  activeAccountId: string | undefined;\n"
"  activeTab: TabId;\n"
"  openPositionsCount: number;\n"
"}) {\n"
"  const [historyTrades, setHistoryTrades] = useState<ClosedTrade[]>([]);\n"
"  const [historyTotal, setHistoryTotal] = useState<number | null>(null);\n"
"  const [historyLoading, setHistoryLoading] = useState(false);\n"
"\n"
+ sl(136, 205)          # loadHistory + the first five effects
+ "\n"
+ count_effect          # open-count-drop effect (positions.length -> openPositionsCount)
+ "\n"
"  return { historyTrades, historyTotal, historyLoading, loadHistory };\n"
"}\n"
)
open(f"{BASE}/positions/useClosedHistory.ts", "w", encoding="utf-8").write(hook)

# ---- rewire PositionsPanel.tsx
hook_import = "import { useClosedHistory } from './positions/useClosedHistory';\n"
hook_call = (
"  const { historyTrades, historyTotal, historyLoading, loadHistory } = useClosedHistory({\n"
"    activeAccountId, activeTab, openPositionsCount: positions.length,\n"
"  });\n"
)
# inject import after the OpenPositionsTab import line
head = sl(1, 61).replace(
    "import { OpenPositionsTab } from './positions/OpenPositionsTab';\n",
    hook_import + "import { OpenPositionsTab } from './positions/OpenPositionsTab';\n")

page = (head               # imports + state up to activeTab (61); history state (62-66) dropped
        + sl(67, 135)      # rest of state .. activeAccountId
        + hook_call
        + sl(218, len(lines)))  # after the history cluster
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 23 done -> positions/useClosedHistory.ts + slimmer PositionsPanel")
