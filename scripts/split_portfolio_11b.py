"""Phase 11b: extract portfolio's two inline tab blocks into components."""
BASE = "src/app/portfolio"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

TYPES = {
    "holdings": "PortfolioSummary['holdings']",
    "handleDownloadTradeStatementPdf": "() => void | Promise<void>",
    "loading": "boolean",
    "page": "number",
    "pdfExporting": "boolean",
    "setPage": "Dispatch<SetStateAction<number>>",
    "totalPages": "number",
    "trades": "Trade[]",
}

TABS = {
    "OverviewTab": {"props": ["holdings"], "jsx": (504, 636), "opener": 503, "closer": 637},
    "HistoryTab": {
        "props": ["handleDownloadTradeStatementPdf","loading","page","pdfExporting","setPage","totalPages","trades"],
        "jsx": (642, 866), "opener": 641, "closer": 867},
}

HDR = """'use client';

import type { Dispatch, SetStateAction } from 'react';
import { clsx } from 'clsx';
import { Button } from '@/components/ui/Button';
import { getDigits } from '@/lib/utils';
import { FileDown } from 'lucide-react';
import { PortfolioSummary, Trade, fmt, tradeExitLabel } from './_shared';
"""

for name, spec in TABS.items():
    props = spec["props"]
    iface = f"interface {name}Props {{\n" + "".join(f"  {p}: {TYPES[p]};\n" for p in props) + "}\n"
    destr = "  const {\n" + "".join(f"    {p},\n" for p in props) + "  } = p;\n"
    a, b = spec["jsx"]
    fn = f"export function {name}(p: {name}Props) {{\n{destr}  return (\n{sl(a, b)}  );\n}}\n"
    open(f"{BASE}/{name}.tsx", "w", encoding="utf-8").write(HDR + "\n" + iface + "\n" + fn)

def el(name, props):
    attrs = "".join(f"            {p}={{{p}}}\n" for p in props)
    return f"          <{name}\n{attrs}          />\n"

page = (sl(1, TABS["OverviewTab"]["opener"])
        + el("OverviewTab", TABS["OverviewTab"]["props"])
        + sl(TABS["OverviewTab"]["closer"], TABS["HistoryTab"]["opener"])
        + el("HistoryTab", TABS["HistoryTab"]["props"])
        + sl(TABS["HistoryTab"]["closer"], len(lines)))

tab_imports = "import { OverviewTab } from './OverviewTab';\nimport { HistoryTab } from './HistoryTab';\n"
page = page.replace(
    "} from './_shared';\n",
    "} from './_shared';\n" + tab_imports, 1)

open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 11b done")
