"""Phase 21: extract admin brokers page types/consts/domainBadge into _shared.
BrokersPage (the stateful container) stays in page.tsx."""
import re
BASE = "src/app/(admin)/brokers"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(
    "// Shared admin-brokers types, constants and helpers.\n\n" + exp(sl(21, 79)))

new_imports = (
"import { Broker, SectionsInfo, SECTION_LABELS, EMPTY_CREATE, domainBadge } from './_shared';\n"
)
page = sl(1, 20) + "\n" + new_imports + "\n" + sl(80, len(lines))
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 21 done -> _shared + slim brokers page")
