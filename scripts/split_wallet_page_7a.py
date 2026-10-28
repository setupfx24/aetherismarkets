"""Phase 7a: extract pure types/helpers/consts + standalone UI primitives
out of wallet/page.tsx. Zero behavior change — verbatim relocation."""
import re
BASE = "src/app/wallet"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

# ---- _shared.tsx : types + pure helpers + consts (lines 39-215), no imports needed
shared = ("// Shared wallet types, pure helpers and constants extracted from page.tsx.\n"
          "// Pure module — no React / icon / store dependencies.\n\n"
          + exp(sl(39, 215)))
open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(shared)

# ---- _components.tsx : FundsDropdown / ContinueButton / Stepper (2304-2484)
comp_hdr = ("'use client';\n\n"
            "import React, { useState, useEffect, useRef } from 'react';\n"
            "import { clsx } from 'clsx';\n"
            "import { ChevronDown, CheckCircle2 } from 'lucide-react';\n\n")
comp_body = re.sub(r'^function (FundsDropdown|ContinueButton|Stepper)\(',
                   r'export function \1(', sl(2304, 2484), flags=re.M)
open(f"{BASE}/_components.tsx", "w", encoding="utf-8").write(comp_hdr + comp_body)

# ---- page.tsx : keep imports(1-38) + new imports + WalletPageContent(216-2297) + default export(2485-2501)
new_imports = (
"import {\n"
"  AccountItem, LiveAccountRow, WalletData, WalletSummaryResponse, WalletListItem,\n"
"  ManualBankDetailsResponse, FundingChannel, FundsTab,\n"
"  prettyMethod, fmtHistoryDate,\n"
"  DEMO_FUNDING_MSG, WITHDRAW_NETWORK_OPTIONS, MAIN_WALLET_OPTION_ID,\n"
"} from './_shared';\n"
"import { FundsDropdown, ContinueButton, Stepper } from './_components';\n"
)
page = sl(1, 38) + "\n" + new_imports + "\n" + sl(216, 2297) + "\n" + sl(2485, 2501)
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 7a done -> _shared.tsx + _components.tsx + slim page.tsx")
