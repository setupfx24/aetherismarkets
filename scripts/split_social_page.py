"""Split trader/social/page.tsx into co-located component files. Run once."""
import re
BASE = "src/app/social"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

HDR = '''\'use client\';

import { useState, useEffect, useCallback, useMemo, Fragment } from \'react\';
import { createPortal } from \'react-dom\';
import { clsx } from \'clsx\';
import toast from \'react-hot-toast\';
import api from \'@/lib/api/client\';
import { getErrorMessage } from \'@/lib/errors\';
import { useAuthStore } from \'@/stores/authStore\';
import MasterEligibilityBanner from \'@/components/social/MasterEligibilityBanner\';
import {
  DollarSign, TrendingUp, ArrowDownToLine, Users, Clock,
  GraduationCap, ShieldCheck, BarChart2, Search, ArrowRight,
} from \'lucide-react\';
'''
SHARED_IMPORT = '''import {
  TabId, SortBy, Provider, ProviderDetail, CopySubscription, CopyTradeRow,
  CopyTradesResponse, PaginatedResponse,
  CopyHistoryRow, CopyHistoryAccount, CopyHistoryResponse,
  MasterTxnFollower, MasterTxn, MasterTxnResponse, TXN_FILTERS,
  Spinner, EmptyState, ErrorBanner, MonthlyChart, StrategyInfoCard,
  TABS, VALID_TAB_IDS, tabFromQuery, SORT_OPTIONS,
} from \'./_shared\';
'''

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

# _shared: base types + small comps + StrategyInfoCard + the two orphan type blocks
shared = HDR + "\n" + exp(sl(27, 124)) + "\n" + exp(sl(126, 133)) + "\n" \
    + exp(sl(134, 144)) + "\n" + exp(sl(145, 156)) + "\n" + exp(sl(157, 182)) + "\n" \
    + exp(sl(1486, 1527)) + "\n" + exp(sl(2152, 2184)) + "\n" + exp(sl(2385, 2424)) + "\n"
open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(shared)

def tab(name, segs, exp_name):
    body = ""
    for (a, b) in segs:
        chunk = re.sub(rf'^function {exp_name}\(', f'export function {exp_name}(', sl(a, b), flags=re.M)
        body += chunk + "\n"
    open(f"{BASE}/{name}.tsx", "w", encoding="utf-8").write(HDR + SHARED_IMPORT + "\n" + body)

tab("LeaderboardTab", [(183, 876)], "LeaderboardTab")          # +TraderCard/DetailModal/CopyModal/TradingAccount
tab("MyCopiesTab", [(877, 1235)], "MyCopiesTab")
tab("BecomeProviderTab", [(1528, 1835)], "BecomeProviderTab")
tab("MyDashboardTab", [(1836, 2149), (2426, 2692)], "MyDashboardTab")  # +MasterTransactionHistory
tab("CopyTradeHistoryTab", [(2186, 2383)], "CopyTradeHistoryTab")

page = sl(1, 25) + "\n" + '''import {
  TabId, Provider, ProviderDetail, CopySubscription,
  Spinner, EmptyState, ErrorBanner, TABS, VALID_TAB_IDS, tabFromQuery,
} from './_shared';
import { LeaderboardTab } from './LeaderboardTab';
import { MyCopiesTab } from './MyCopiesTab';
import { BecomeProviderTab } from './BecomeProviderTab';
import { MyDashboardTab } from './MyDashboardTab';
import { CopyTradeHistoryTab } from './CopyTradeHistoryTab';
''' + "\n" + sl(1236, 1485) + "\n"
open(PAGE, "w", encoding="utf-8").write(page)
print("Split done -> _shared + 5 tabs + slim page")
