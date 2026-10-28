"""Phase 9a: extract admin trades page's standalone types, helpers and
presentational components into _shared.tsx + _components.tsx. Verbatim."""
import re
BASE = "src/app/(admin)/trades"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

# ---- _shared.tsx : types + TABS + helpers + Tick (all pure, no imports)
shared = ("// Shared admin-trades types, constants and pure helpers. Pure module.\n\n"
          + exp(sl(21, 124)) + "\n" + exp(sl(162, 162)))
open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(shared)

# ---- _components.tsx : Modal + TableSkeleton
comp_hdr = ("'use client';\n\n"
            "import React from 'react';\n"
            "import { cn } from '@/lib/utils';\n"
            "import { X } from 'lucide-react';\n\n")
comp = comp_hdr + exp(sl(126, 146)) + "\n" + exp(sl(148, 160))
open(f"{BASE}/_components.tsx", "w", encoding="utf-8").write(comp)

# ---- rewrite page.tsx
new_imports = (
"import {\n"
"  Position, PendingOrder, ClosedTrade, TabId, ModalType, Tick,\n"
"  TABS, formatMoney, formatDate,\n"
"} from './_shared';\n"
"import { Modal, TableSkeleton } from './_components';\n"
)
page = sl(1, 20) + "\n" + new_imports + "\n" + sl(164, len(lines))
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 9a done -> _shared.tsx + _components.tsx + slim page.tsx")
