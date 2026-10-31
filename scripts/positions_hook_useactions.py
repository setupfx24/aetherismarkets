"""Phase 26: extract PositionsPanel's trade-action cluster into a
usePositionActions() hook — the close dialog, partial/bulk close and SL/TP
edit: their state, the escape-to-dismiss effect, and the three async submit
handlers. The hook re-selects the imperative store actions used only by these
handlers (removePosition / updatePosition / resolvePositionId) and takes
loadHistory so a close refreshes the closed-trade list. refreshPositions /
refreshAccount stay in the container too (handleRefresh needs them). JSX in the
container keeps working — it references the setters/handlers the hook returns."""
BASE = "src/components/trading"
PAGE = f"{BASE}/PositionsPanel.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

hook = (
"import { useState, useEffect } from 'react';\n"
"import { useTradingStore } from '@/stores/tradingStore';\n"
"import api from '@/lib/api/client';\n"
"import toast from 'react-hot-toast';\n"
"import { sounds, unlockAudio } from '@/lib/sounds';\n"
"import type { CloseModal, SltpEdit, BulkCloseType } from './_shared';\n"
"\n"
"/**\n"
" * Trade-action domain for the positions panel: the close dialog, partial /\n"
" * bulk close and SL/TP edit — their state, the escape-to-dismiss handler, and\n"
" * the three async submit handlers. Reads the imperative store actions it needs\n"
" * directly; takes `loadHistory` so a close refreshes the closed-trade list.\n"
" */\n"
"export function usePositionActions({ loadHistory }: {\n"
"  loadHistory: () => void | Promise<void>;\n"
"}) {\n"
"  const removePosition = useTradingStore((s) => s.removePosition);\n"
"  const updatePosition = useTradingStore((s) => s.updatePosition);\n"
"  const refreshPositions = useTradingStore((s) => s.refreshPositions);\n"
"  const refreshAccount = useTradingStore((s) => s.refreshAccount);\n"
"  const resolvePositionId = useTradingStore((s) => s.resolvePositionId);\n"
"\n"
"  const [closeModal, setCloseModal] = useState<CloseModal>(null);\n"
"  const [closeSubmitting, setCloseSubmitting] = useState(false);\n"
"  const [sltpEdit, setSltpEdit] = useState<SltpEdit>(null);\n"
"  const [sltpSaving, setSltpSaving] = useState(false);\n"
"  const [bulkConfirm, setBulkConfirm] = useState<BulkCloseType | null>(null);\n"
"  const [bulkBusy, setBulkBusy] = useState(false);\n"
"\n"
+ sl(105, 115)          # escape-to-dismiss effect
+ "\n"
+ sl(136, 319)          # closePosition + executeBulkClose + saveSltpEdit
+ "\n"
"  return {\n"
"    closeModal, setCloseModal, closeSubmitting, setCloseSubmitting,\n"
"    sltpEdit, setSltpEdit, sltpSaving, setSltpSaving,\n"
"    bulkConfirm, setBulkConfirm, bulkBusy, setBulkBusy,\n"
"    closePosition, executeBulkClose, saveSltpEdit,\n"
"  };\n"
"}\n"
)
open(f"{BASE}/positions/usePositionActions.ts", "w", encoding="utf-8").write(hook)

# ---- rewire PositionsPanel.tsx
hook_import = "import { usePositionActions } from './positions/usePositionActions';\n"
hook_call = (
"  const {\n"
"    closeModal, setCloseModal, closeSubmitting, setCloseSubmitting,\n"
"    sltpEdit, setSltpEdit, sltpSaving, setSltpSaving,\n"
"    bulkConfirm, setBulkConfirm, bulkBusy, setBulkBusy,\n"
"    closePosition, executeBulkClose, saveSltpEdit,\n"
"  } = usePositionActions({ loadHistory });\n"
)

# head: imports + component start, dropping the 3 handler-only store selectors
# (56 removePosition, 57 updatePosition, 60 resolvePositionId) and the 6 action
# state decls (63,64,66,67,68,69) while keeping toolbarBusy (65).
head = (sl(1, 55)       # imports .. accounts selector
        + sl(58, 59)    # refreshPositions + refreshAccount (stay — handleRefresh)
        + sl(61, 62)    # instruments + activeTab
        + sl(65, 65)    # toolbarBusy (stays)
        + sl(70, 104))  # terminalOpenCardView .. lossPositions (before escape effect)
head = head.replace(
    "import { useClosedHistory } from './positions/useClosedHistory';\n",
    "import { useClosedHistory } from './positions/useClosedHistory';\n" + hook_import)

page = (head
        + sl(116, 134)  # getDigits + accountLabel + activeAccountId + useClosedHistory (escape 105-115 dropped)
        + hook_call
        + sl(320, len(lines)))  # blank + handleRefresh onward (handlers 136-319 dropped)
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 26 done -> positions/usePositionActions.ts + slimmer PositionsPanel")
