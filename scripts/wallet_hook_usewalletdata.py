"""Phase 22a: extract the wallet data layer into a useWalletData() hook.
Moves fetchData + its state + fmt + the initial-load effect verbatim into
src/app/wallet/hooks/useWalletData.ts; the container calls the hook."""
import os
BASE = "src/app/wallet"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])
os.makedirs(f"{BASE}/hooks", exist_ok=True)

hook = (
"import { useState, useEffect, useCallback, useRef } from 'react';\n"
"import toast from 'react-hot-toast';\n"
"import api from '@/lib/api/client';\n"
"import { formatCurrency } from '@/lib/formatters';\n"
"import type {\n"
"  WalletData, LiveAccountRow, AccountItem, WalletSummaryResponse, WalletListItem,\n"
"} from '../_shared';\n"
"\n"
"/**\n"
" * Core wallet data layer. Loads /wallet/summary + /wallet/withdrawals +\n"
" * /accounts, derives the WalletData snapshot and the live-accounts list, and\n"
" * exposes `fetchData(isRefresh?)` that the deposit / withdrawal / transfer\n"
" * flows call to refresh after a successful write. All of the loader's\n"
" * setState churn (and the generation guard) stays private to the hook; the\n"
" * component only ever sees the resolved values.\n"
" */\n"
"export function useWalletData(accountFromUrl: string | null) {\n"
+ sl(71, 80)
+ "\n"
+ sl(191, 315)
+ "\n"
"  useEffect(() => {\n"
"    void fetchData();\n"
"  }, [fetchData]);\n"
"\n"
+ sl(321, 324)
+ "\n"
"  return {\n"
"    wallet, liveAccounts, demoFundingBlocked, loading, refreshing, loadError,\n"
"    fetchData, fmt,\n"
"  };\n"
"}\n"
)
open(f"{BASE}/hooks/useWalletData.ts", "w", encoding="utf-8").write(hook)

# ---- rewrite page.tsx: inject import, replace data-layer decls with hook call
hook_import = "import { useWalletData } from './hooks/useWalletData';\n"
hook_call = (
"  const {\n"
"    wallet, liveAccounts, demoFundingBlocked, loading, refreshing, loadError,\n"
"    fetchData, fmt,\n"
"  } = useWalletData(accountFromUrl);\n"
)
page = (sl(1, 50) + hook_import
        + sl(51, 70)              # function start + auth/router/searchParams/accountFromUrl
        + hook_call + "\n"
        + sl(81, 190)             # tab/deposit/withdraw/transfer state + openCryptoGatewayCheckout
        + "\n"
        + sl(325, len(lines)))    # remaining effects/handlers/derived/return
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 22a done -> hooks/useWalletData.ts + slimmer container")
