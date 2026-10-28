"""Phase 7b: extract the four render*Tab closures from WalletPageContent into
co-located presentational components. Behavior unchanged — JSX moved verbatim,
every closed-over binding passed explicitly as a typed prop."""
BASE = "src/app/wallet"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

TYPES = {
    "wallet": "WalletData | null",
    "liveAccounts": "LiveAccountRow[]",
    "accountOptionsForFunding": "ReadonlyArray<{ id: string; label: string; sublabel?: string }>",
    "confirmAmount": "string",
    "confirmSubmitting": "boolean",
    "confirmTxId": "string",
    "confirmingId": "string | null",
    "depositCanContinue": "boolean",
    "depositSubmitting": "boolean",
    "localBankingRequests": "WalletListItem[]",
    "openRazorpayCheckout": "(deposit: WalletListItem) => void | Promise<void>",
    "openRazorpayForAwaitingDeposit": "(deposit: WalletListItem) => void | Promise<void>",
    "rzpCreatingForId": "string | null",
    "rzpPayAmountByDeposit": "Record<string, string>",
    "setConfirmAmount": "Dispatch<SetStateAction<string>>",
    "setConfirmFile": "Dispatch<SetStateAction<File | null>>",
    "setConfirmTxId": "Dispatch<SetStateAction<string>>",
    "setConfirmingId": "Dispatch<SetStateAction<string | null>>",
    "setDepositProofFile": "Dispatch<SetStateAction<File | null>>",
    "setRzpPayAmountByDeposit": "Dispatch<SetStateAction<Record<string, string>>>",
    "submitDeposit": "() => void | Promise<void>",
    "submitLocalBankingProof": "(depositId: string) => void | Promise<void>",
    "depositAccount": "LiveAccountRow | null",
    "depositAccountId": "string | null",
    "depositAmount": "string",
    "depositAmountValid": "boolean",
    "depositMinDeposit": "number",
    "depositTxId": "string",
    "depositUiSection": "'crypto' | 'local_banking'",
    "cryptoGatewayBusy": "boolean",
    "manualBankInfo": "ManualBankDetailsResponse | null",
    "openCryptoGatewayCheckout": "() => void | Promise<void>",
    "setDepositAccountId": "Dispatch<SetStateAction<string | null>>",
    "setDepositAmount": "Dispatch<SetStateAction<string>>",
    "setDepositTxId": "Dispatch<SetStateAction<string>>",
    "setDepositUiSection": "Dispatch<SetStateAction<'crypto' | 'local_banking'>>",
    "fmt": "(n: number) => string",
    "kycApproved": "boolean",
    "linkedWalletAddress": "string",
    "manualWithdrawNotes": "string",
    "manualWithdrawUpi": "string",
    "router": "ReturnType<typeof useRouter>",
    "setManualWithdrawNotes": "Dispatch<SetStateAction<string>>",
    "setManualWithdrawUpi": "Dispatch<SetStateAction<string>>",
    "setManualWithdrawQrFile": "Dispatch<SetStateAction<File | null>>",
    "setWithdrawAccountId": "Dispatch<SetStateAction<string | null>>",
    "setWithdrawAmount": "Dispatch<SetStateAction<string>>",
    "setWithdrawCryptoAddress": "Dispatch<SetStateAction<string>>",
    "setWithdrawNetwork": "Dispatch<SetStateAction<'tron' | 'bsc' | 'eth'>>",
    "setWithdrawUiSection": "Dispatch<SetStateAction<'crypto' | 'bank'>>",
    "submitWithdraw": "(stepUpChallengeId?: string) => void | Promise<void>",
    "withdrawAccountId": "string | null",
    "withdrawActiveNetwork": "(typeof WITHDRAW_NETWORK_OPTIONS)[number]",
    "withdrawAddrTrimmed": "string",
    "withdrawAddrValid": "boolean",
    "withdrawAmount": "string",
    "withdrawAmountNumber": "number",
    "withdrawCanContinue": "boolean",
    "withdrawCryptoAddress": "string",
    "withdrawNetwork": "'tron' | 'bsc' | 'eth'",
    "withdrawSubmitting": "boolean",
    "withdrawUiSection": "'crypto' | 'bank'",
    "transferSourceId": "string",
    "transferDestinationId": "string",
    "transferAmount": "string",
    "transferCanContinue": "boolean",
    "transferSubmitting": "boolean",
    "submitTransfer": "() => void | Promise<void>",
    "setTransferSourceId": "Dispatch<SetStateAction<string>>",
    "setTransferDestinationId": "Dispatch<SetStateAction<string>>",
    "setTransferAmount": "Dispatch<SetStateAction<string>>",
    "historyItems": "WalletListItem[]",
    "historyLoading": "boolean",
    "historyPager": "ReturnType<typeof usePagination<WalletListItem>>",
    "userEmail": "string",
    "userFullName": "string",
}

TABS = {
    "DepositTab": {
        "props": ["accountOptionsForFunding","confirmAmount","confirmSubmitting","confirmTxId","confirmingId",
                  "cryptoGatewayBusy","depositAccount","depositAccountId","depositAmount","depositAmountValid",
                  "depositCanContinue","depositMinDeposit","depositSubmitting","depositTxId","depositUiSection",
                  "localBankingRequests","manualBankInfo","openCryptoGatewayCheckout","openRazorpayCheckout",
                  "openRazorpayForAwaitingDeposit","rzpCreatingForId","rzpPayAmountByDeposit","setConfirmAmount",
                  "setConfirmFile","setConfirmTxId","setConfirmingId","setDepositAccountId","setDepositAmount",
                  "setDepositProofFile","setDepositTxId","setDepositUiSection","setRzpPayAmountByDeposit",
                  "submitDeposit","submitLocalBankingProof","wallet"],
        "range": (1209, 1643), "style": "paren",
    },
    "WithdrawalTab": {
        "props": ["accountOptionsForFunding","fmt","kycApproved","linkedWalletAddress","liveAccounts","manualWithdrawNotes","manualWithdrawUpi",
                  "router","setManualWithdrawNotes","setManualWithdrawQrFile","setManualWithdrawUpi","setWithdrawAccountId",
                  "setWithdrawAmount","setWithdrawCryptoAddress","setWithdrawNetwork","setWithdrawUiSection","submitWithdraw",
                  "wallet","withdrawAccountId","withdrawActiveNetwork","withdrawAddrTrimmed","withdrawAddrValid","withdrawAmount",
                  "withdrawAmountNumber","withdrawCanContinue","withdrawCryptoAddress","withdrawNetwork","withdrawSubmitting","withdrawUiSection"],
        "range": (1645, 1862), "style": "paren",
    },
    "TransferTab": {
        "props": ["wallet","liveAccounts","transferSourceId","transferDestinationId","transferAmount","transferCanContinue",
                  "transferSubmitting","submitTransfer","setTransferSourceId","setTransferDestinationId","setTransferAmount"],
        "range": (1864, 1948), "style": "block",
    },
    "HistoryTab": {
        "props": ["wallet","historyItems","historyLoading","historyPager","fmt","userEmail","userFullName"],
        "range": (1949, 2071), "style": "paren",
    },
}

def strip_wrapper(a, b):
    """Return the inner body of a `const renderX = () => ( ... );` / `{ ... };`
    closure: drop the opener line, trailing blank lines, and the final closer."""
    fl = sl(a, b).splitlines()
    fl = fl[1:]                              # drop `const renderX = () => (` / `{`
    while fl and fl[-1].strip() == '':       # drop trailing blank lines
        fl.pop()
    assert fl and fl[-1].strip() in (');', '};'), f"{a}-{b} closer was {fl[-1]!r}"
    fl.pop()                                 # drop the closer
    return "\n".join(fl) + "\n"

HDR = """'use client';

import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import type { Dispatch, SetStateAction } from 'react';
import { useRouter } from 'next/navigation';
import { formatCurrency } from '@/lib/formatters';
import api, { getApiBase } from '@/lib/api/client';
import {
  Wallet as WalletIcon, CreditCard, ArrowUpFromLine, ArrowLeftRight,
  History as HistoryIcon, ChevronDown, RefreshCcw, CheckCircle2, Hourglass, FileText,
} from 'lucide-react';
import { downloadWalletStatementPdf } from '@/lib/pdf/walletStatementPdf';
import Pagination, { usePagination } from '@/components/ui/Pagination';
import {
  LiveAccountRow, WalletData, WalletListItem, ManualBankDetailsResponse,
  prettyMethod, fmtHistoryDate, WITHDRAW_NETWORK_OPTIONS, MAIN_WALLET_OPTION_ID,
} from './_shared';
import { FundsDropdown, ContinueButton, Stepper } from './_components';
"""

for name, spec in TABS.items():
    props = spec["props"]
    iface = f"interface {name}Props {{\n" + "".join(
        f"  {p}: {TYPES[p]};\n" for p in props) + "}\n"
    destructure = "  const {\n" + "".join(f"    {p},\n" for p in props) + "  } = p;\n"
    a, b = spec["range"]
    body = strip_wrapper(a, b)
    if spec["style"] == "paren":
        fn = f"export function {name}(p: {name}Props) {{\n{destructure}  return (\n{body}  );\n}}\n"
    else:  # block: body already contains `const ...` + `return (...)`
        fn = f"export function {name}(p: {name}Props) {{\n{destructure}{body}}}\n"
    open(f"{BASE}/{name}.tsx", "w", encoding="utf-8").write(HDR + "\n" + iface + "\n" + fn)

# ---- rewrite page.tsx : drop render fns (1209-2072), import + use the 4 tabs
head = sl(1, 1208)
tail = sl(2073, len(lines))

tab_imports = (
"import { DepositTab } from './DepositTab';\n"
"import { WithdrawalTab } from './WithdrawalTab';\n"
"import { TransferTab } from './TransferTab';\n"
"import { HistoryTab } from './HistoryTab';\n")
head = head.replace(
    "import { FundsDropdown, ContinueButton, Stepper } from './_components';\n",
    "import { FundsDropdown, ContinueButton, Stepper } from './_components';\n" + tab_imports)

def jsx(name, props):
    attrs = "".join(f"                {p}={{{p}}}\n" for p in props)
    return f"(\n              <{name}\n{attrs}              />\n            )"

for key, name in [("deposit","DepositTab"),("withdrawal","WithdrawalTab"),
                  ("transfer","TransferTab"),("history","HistoryTab")]:
    render = {"deposit":"renderDepositTab","withdrawal":"renderWithdrawalTab",
              "transfer":"renderTransferTab","history":"renderHistoryTab"}[key]
    tail = tail.replace(f"{{tab === '{key}' && {render}()}}",
                        f"{{tab === '{key}' && {jsx(name, TABS[name]['props'])}}}")

open(PAGE, "w", encoding="utf-8").write(head + tail)
print("Phase 7b done -> 4 tab files + slim page.tsx")
