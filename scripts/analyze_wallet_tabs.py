"""Compute, for each render*Tab closure, exactly which WalletPageContent-scope
bindings it references (= the props it needs). Props must be a subset of the
component's own declared bindings, so we build that set then intersect."""
import re
PAGE = "frontend/trader/src/app/wallet/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines()

# Component scope: whole WalletPageContent body (49 .. 2072, before the main
# return). The 2-space-indent filter below keeps only component-scope bindings
# and excludes render-fn internals (indented 4+), so scanning the full body is
# safe and catches bindings declared *between* the render closures (e.g. 1195).
scope_lines = lines[48:2072]

bindings = set()
# Component-scope bindings are declared at EXACTLY 2-space indent inside
# WalletPageContent. Deeper indent = a local inside a handler/callback, not a prop.
for ln in scope_lines:
    if not re.match(r'^  (const|let|function)\b', ln):
        continue
    # const [a, b, ...] = ...
    m = re.match(r'^  const\s*\[([^\]]+)\]\s*=', ln)
    if m:
        for name in m.group(1).split(','):
            n = name.strip()
            if re.match(r'^[A-Za-z_$][\w$]*$', n):
                bindings.add(n)
        continue
    # const name = / let name = / function name(
    m = re.match(r'^  (?:const|let)\s+([A-Za-z_$][\w$]*)\s*=', ln) or \
        re.match(r'^  function\s+([A-Za-z_$][\w$]*)', ln)
    if m:
        bindings.add(m.group(1))

# Render function ranges (1-indexed inclusive) in current file
ranges = {
    'renderTabBar':        (1152, 1208),
    'renderDepositTab':    (1209, 1644),
    'renderWithdrawalTab': (1645, 1863),
    'renderTransferTab':   (1864, 1948),
    'renderHistoryTab':    (1949, 2072),
}

def body(a, b): return "\n".join(lines[a-1:b])

# All word tokens, NO string/comment stripping. Over-inclusion (a binding name
# mentioned in a comment) is harmless — it becomes an unused prop that still
# compiles — whereas any stripping risks dropping a real usage (false negative),
# which breaks the build. The intersection with `bindings` filters out property
# names, JSX attrs and keywords, so raw tokens are safe.
def idents(src):
    return set(re.findall(r'[A-Za-z_$][\w$]*', src))

for name, (a, b) in ranges.items():
    used = sorted(bindings & idents(body(a, b)))
    # locals declared inside the render fn itself are not props
    local = set()
    for m in re.finditer(r'(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=', body(a, b)):
        local.add(m.group(1))
    for m in re.finditer(r'const\s*\[([^\]]+)\]\s*=', body(a, b)):
        for x in m.group(1).split(','):
            local.add(x.strip())
    props = [u for u in used if u not in local]
    print(f"\n== {name}  ({a}-{b}, {b-a+1} lines) : {len(props)} props ==")
    print("  " + ", ".join(props))
