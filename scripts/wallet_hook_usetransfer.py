"""Phase 22c: extract the transfer domain into useTransfer(). Transfer is
independent of deposit/withdraw — its state, default-picker effect, submit
handler and validation all move into one hook that takes the shared wallet
context (wallet/liveAccounts/accountFromUrl/demoFundingBlocked/fetchData)."""
BASE = "src/app/wallet"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

hook = (
"import { useState, useEffect } from 'react';\n"
"import toast from 'react-hot-toast';\n"
"import api from '@/lib/api/client';\n"
"import { DEMO_FUNDING_MSG, MAIN_WALLET_OPTION_ID } from '../_shared';\n"
"import type { WalletData, LiveAccountRow } from '../_shared';\n"
"\n"
"/**\n"
" * Transfer-between-accounts domain: source/destination/amount form, the\n"
" * default-picker effect (deep-link aware), the main↔trading submit, and the\n"
" * can-continue validation. Takes the shared wallet context so it can refresh\n"
" * balances after a successful transfer.\n"
" */\n"
"export function useTransfer({\n"
"  wallet, liveAccounts, accountFromUrl, demoFundingBlocked, fetchData,\n"
"}: {\n"
"  wallet: WalletData | null;\n"
"  liveAccounts: LiveAccountRow[];\n"
"  accountFromUrl: string | null;\n"
"  demoFundingBlocked: boolean;\n"
"  fetchData: (isRefresh?: boolean) => Promise<void>;\n"
"}) {\n"
+ sl(165, 168)              # transfer state
+ "\n"
+ sl(211, 230)             # default-picker effect (+ its comment)
+ "\n"
+ sl(836, 892)             # submitTransfer (+ JSDoc)
+ "\n"
+ sl(930, 938)             # transfer validation derived
+ "\n"
"  return {\n"
"    transferSourceId, setTransferSourceId, transferDestinationId, setTransferDestinationId,\n"
"    transferAmount, setTransferAmount, transferSubmitting, submitTransfer, transferCanContinue,\n"
"  };\n"
"}\n"
)
open(f"{BASE}/hooks/useTransfer.ts", "w", encoding="utf-8").write(hook)

hook_import = "import { useTransfer } from './hooks/useTransfer';\n"
hook_call = (
"  const {\n"
"    transferSourceId, setTransferSourceId, transferDestinationId, setTransferDestinationId,\n"
"    transferAmount, setTransferAmount, transferSubmitting, submitTransfer, transferCanContinue,\n"
"  } = useTransfer({ wallet, liveAccounts, accountFromUrl, demoFundingBlocked, fetchData });\n"
)

head = sl(1, 52).replace(
    "import { useWalletHistory } from './hooks/useWalletHistory';\n",
    "import { useWalletHistory } from './hooks/useWalletHistory';\n" + hook_import)

page = (head + sl(53, 164)   # function start .. transfer-form comment (161-164)
        + hook_call
        + sl(169, 210)       # blank .. deposit/withdraw picker effect, before transfer effect
        + sl(231, 835)       # after transfer effect .. before submitTransfer JSDoc
        + sl(893, 929)       # after submitTransfer .. deposit/withdraw derived
        + sl(939, len(lines)))  # after transfer derived .. end
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 22c done -> hooks/useTransfer.ts + slimmer container")
