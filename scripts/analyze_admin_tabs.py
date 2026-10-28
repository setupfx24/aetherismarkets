"""Compute each admin-trades inline tab block's props (free variables).
Robust raw-token matching (no string stripping)."""
import re
PAGE = "frontend/admin/src/app/(admin)/trades/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines()

# Component scope: function body 28 .. 648 (before `return (` at 649).
bindings = set()
for ln in lines[27:648]:
    if not re.match(r'^  (const|let|function)\b', ln):
        continue
    m = re.match(r'^  const\s*\[([^\]]+)\]\s*=', ln)
    if m:
        for n in m.group(1).split(','):
            n = n.strip()
            if re.match(r'^[A-Za-z_$][\w$]*$', n):
                bindings.add(n)
        continue
    m = re.match(r'^  (?:const|let)\s+([A-Za-z_$][\w$]*)\s*=', ln) or \
        re.match(r'^  function\s+([A-Za-z_$][\w$]*)', ln)
    if m:
        bindings.add(m.group(1))

ranges = {
    "OpenPositionsTab": (785, 956),
    "PendingOrdersTab": (961, 1000),
    "TradeHistoryTab":  (1005, 1092),
}
def body(a, b): return "\n".join(lines[a-1:b])
def idents(src): return set(re.findall(r'[A-Za-z_$][\w$]*', src))

for name, (a, b) in ranges.items():
    used = bindings & idents(body(a, b))
    local = set()
    for m in re.finditer(r'(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=', body(a, b)):
        local.add(m.group(1))
    for m in re.finditer(r'const\s*\[([^\]]+)\]\s*=', body(a, b)):
        for x in m.group(1).split(','):
            local.add(x.strip())
    props = sorted(u for u in used if u not in local)
    print(f"\n== {name} ({a}-{b}, {b-a+1} lines) : {len(props)} props ==")
    print("  " + ", ".join(props))
