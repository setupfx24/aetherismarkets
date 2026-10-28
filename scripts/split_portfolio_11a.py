"""Phase 11a: extract portfolio page types + helpers + consts into _shared.tsx."""
import re
BASE = "src/app/portfolio"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

shared = ("// Shared portfolio types, helpers and constants.\n"
          "import { closeReasonLabel } from '@/lib/closeReason';\n\n"
          + exp(sl(36, 184)))
open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(shared)

new_imports = (
"import {\n"
"  PortfolioSummary, PerformanceData, Trade, AccountOption,\n"
"  fmt, tradeExitLabel, parseAccountId, TF_TO_PERIOD, UUID_RE,\n"
"} from './_shared';\n"
)
page = sl(1, 34) + "\n" + new_imports + "\n" + sl(186, len(lines))
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 11a done")
