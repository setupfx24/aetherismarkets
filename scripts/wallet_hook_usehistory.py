"""Phase 22b: extract the wallet history read-layer into useWalletHistory()."""
import os
BASE = "src/app/wallet"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

hook = (
"import { useState, useEffect, useCallback } from 'react';\n"
"import api from '@/lib/api/client';\n"
"import { usePagination } from '@/components/ui/Pagination';\n"
"import type { WalletListItem, FundsTab } from '../_shared';\n"
"\n"
"/**\n"
" * Transaction-history read layer. Merges settled deposits, withdrawals and\n"
" * internal transfer legs into one reverse-chronological list, paginated at\n"
" * 10/page, and (re)loads it whenever the History tab is active.\n"
" */\n"
"export function useWalletHistory(tab: FundsTab) {\n"
"  const [historyItems, setHistoryItems] = useState<WalletListItem[]>([]);\n"
"  const historyPager = usePagination(historyItems, 10);\n"
"  const [historyLoading, setHistoryLoading] = useState(false);\n"
"\n"
+ sl(518, 563)
+ "\n"
+ sl(565, 568)
+ "\n"
"  return { historyItems, historyLoading, historyPager };\n"
"}\n"
)
open(f"{BASE}/hooks/useWalletHistory.ts", "w", encoding="utf-8").write(hook)

hook_import = "import { useWalletHistory } from './hooks/useWalletHistory';\n"
hook_call = "  const { historyItems, historyLoading, historyPager } = useWalletHistory(tab);\n"

# inject import after the useWalletData import (line 51)
head = sl(1, 51).replace(
    "import { useWalletData } from './hooks/useWalletData';\n",
    "import { useWalletData } from './hooks/useWalletData';\n" + hook_import)

page = (head + sl(52, 182)      # through just before history state (183)
        + hook_call
        + sl(186, 517)          # body up to just before the loadHistory comment (518)
        + sl(569, len(lines)))  # after the history effect
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 22b done -> hooks/useWalletHistory.ts + slimmer container")
