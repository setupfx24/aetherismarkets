"""Phase 8a: extract PositionsPanel's standalone types, pure helpers and
presentational sub-components into positions/_shared.tsx + _components.tsx.
Zero behavior change — verbatim relocation."""
import os, re
BASE = "src/components/trading"
SUB = f"{BASE}/positions"
PAGE = f"{BASE}/PositionsPanel.tsx"
os.makedirs(SUB, exist_ok=True)
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

# ---- _shared.tsx : types + pure helpers + closeReasonBadge
shared_hdr = ("import type { Position, InstrumentInfo } from '@/stores/tradingStore';\n"
              "import { closeReasonLabel } from '@/lib/closeReason';\n\n")
shared = shared_hdr + exp(sl(37, 93)) + "\n" + exp(sl(105, 168))
open(f"{SUB}/_shared.tsx", "w", encoding="utf-8").write(shared)

# ---- _components.tsx : AiBadge + TerminalPositionStaticCard
comp_hdr = ("'use client';\n\n"
            "import { clsx } from 'clsx';\n"
            "import type { Position } from '@/stores/tradingStore';\n"
            "import { grossPnl } from '@/lib/pnl';\n"
            "import AnimatedPrice from '@/components/ui/AnimatedPrice';\n"
            "import { ArrowRight, TrendingUp, TrendingDown } from 'lucide-react';\n"
            "import { formatPositionOpenedAt } from './_shared';\n\n")
comp = comp_hdr + exp(sl(95, 103)) + "\n" + exp(sl(170, 312))
open(f"{SUB}/_components.tsx", "w", encoding="utf-8").write(comp)

# ---- rewrite PositionsPanel.tsx
new_imports = (
"import {\n"
"  ClosedTrade, CloseModal, SltpEdit, BulkCloseType, TabId, PositionsPanelProps,\n"
"  closeReasonBadge, downloadCsv, estimatePositionMargin,\n"
"  partitionCloneLots, snapLotsForCloseFraction, formatLotsInput,\n"
"} from './positions/_shared';\n"
"import { AiBadge, TerminalPositionStaticCard } from './positions/_components';\n"
)
page = sl(1, 35) + "\n" + new_imports + "\n" + sl(314, len(lines))
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 8a done -> positions/_shared.tsx + positions/_components.tsx + slim PositionsPanel.tsx")
