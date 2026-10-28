"""Phase 19: split trader dashboard/page.tsx (979) — types/consts -> _shared,
the 13 presentational components -> _components; BrokerHome stays in page."""
import re
BASE = "src/app/dashboard"
PAGE = f"{BASE}/page.tsx"
lines = open(PAGE, encoding="utf-8").read().splitlines(keepends=True)
def sl(a, b): return "".join(lines[a-1:b])

def exp(src):
    out = []
    for ln in src.splitlines(keepends=True):
        out.append(("export " + ln) if re.match(r'^(interface|type|const|function) ', ln) else ln)
    return "".join(out)

# ---- _shared.tsx : types + MOVER_META/TOP_MOVER_SYMBOLS/tradeUrl + StatTone/STAT_TONE
open(f"{BASE}/_shared.tsx", "w", encoding="utf-8").write(
    "// Shared dashboard types, constants and the stat-tone palette.\n\n"
    + exp(sl(30, 107)) + "\n" + exp(sl(519, 527)))

# ---- _components.tsx : the 13 presentational components (427-518 + 528-979)
comp_hdr = """'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { clsx } from 'clsx';
import { animate, motion, useMotionValue, useReducedMotion } from 'framer-motion';
import BrandCard from '@/components/ui/BrandCard';
import {
  ChevronDown, ArrowDownToLine, ArrowUpFromLine,
  TrendingUp, TrendingDown, ArrowRight, ExternalLink, Loader2, Clock,
} from 'lucide-react';
import Pagination, { usePagination } from '@/components/ui/Pagination';
import { formatCurrency as fmtUsd, formatNumber as fmtNum } from '@/lib/formatters';
import {
  AccountRow, Banner, MoverRow, PositionRow, StatTone, STAT_TONE, tradeUrl,
} from './_shared';
"""
comps = exp(sl(427, 518)) + "\n" + exp(sl(528, 979))
open(f"{BASE}/_components.tsx", "w", encoding="utf-8").write(comp_hdr + "\n" + comps)

# ---- page.tsx : imports + DashboardPage + BrokerHome (108-426)
new_imports = (
"import {\n"
"  AccountRow, Banner, PriceTick, PublicQuote, MoverRow, BarRow, PositionRow,\n"
"  MOVER_META, TOP_MOVER_SYMBOLS, tradeUrl, StatTone, STAT_TONE,\n"
"} from './_shared';\n"
"import {\n"
"  QuickAction, TradesSection, StatChip, AnimatedMoney, BigStat, LocalClock,\n"
"  TickDial, AccountBalanceCard, Stat, Sparkline, TopMoversCard, BannerStrip, Card,\n"
"} from './_components';\n"
)
page = sl(1, 29) + "\n" + new_imports + "\n" + sl(108, 426)
open(PAGE, "w", encoding="utf-8").write(page)
print("Phase 19 done -> _shared + _components + slim dashboard page")
