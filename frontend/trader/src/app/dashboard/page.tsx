'use client';

/**
 * Broker home — replaces the old open-positions / quick-actions dashboard.
 * Layout follows the Elev8-style brief: account balance card with action
 * buttons, popular deposit methods, top daily movers, status program /
 * rewards, invite-friends banner, deposit bonus, and the existing admin-
 * configurable banner carousel.
 */

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { clsx } from 'clsx';
import { animate, motion, useMotionValue, useReducedMotion } from 'framer-motion';
import BrandCard from '@/components/ui/BrandCard';
import {
  ChevronDown, ArrowDownToLine, ArrowUpFromLine,
  TrendingUp, TrendingDown, ArrowRight,
  ExternalLink, Loader2,
  Wallet as WalletIcon, LineChart, Bot, Clock } from 'lucide-react';
import DashboardShell from '@/components/layout/DashboardShell';
import WorldMarketsMap from '@/components/dashboard/WorldMarketsMap';
import Pagination, { usePagination } from '@/components/ui/Pagination';
import api from '@/lib/api/client';
import { useAuthStore } from '@/stores/authStore';
import { formatCurrency as fmtUsd, formatNumber as fmtNum } from '@/lib/formatters';


import {
  AccountRow, Banner, PriceTick, PublicQuote, MoverRow, BarRow, PositionRow,
  MOVER_META, TOP_MOVER_SYMBOLS, tradeUrl, StatTone, STAT_TONE,
} from './_shared';
import {
  QuickAction, TradesSection, StatChip, AnimatedMoney, BigStat, LocalClock,
  TickDial, AccountBalanceCard, Stat, Sparkline, TopMoversCard, BannerStrip, Card,
} from './_components';

export default function DashboardPage() {
  return (
    <DashboardShell>
      <BrokerHome />
    </DashboardShell>
  );
}

function BrokerHome() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [movers, setMovers] = useState<MoverRow[]>([]);
  // Public quotes (real, free sources) — detail + fallback for the feed.
  const publicRef = useRef<Record<string, PublicQuote>>({});
  const lastTicksRef = useRef<PriceTick[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [trades, setTrades] = useState<PositionRow[]>([]);
  // Cached daily-open bars — these don't change intraday, so we fetch
  // once on mount and reuse across every mover refresh. The poll only
  // re-pulls the cheap /instruments/prices/all endpoint.
  const dayOpenBarsRef = useRef<BarRow[][]>([]);

  const refreshAccounts = useCallback(async (opts: { silent?: boolean } = {}) => {
    try {
      const accs = await api.get<{ items: AccountRow[] } | AccountRow[]>('/accounts');
      const list: AccountRow[] = Array.isArray(accs) ? accs : (accs as { items: AccountRow[] }).items || [];
      setAccounts(list);
      if (list.length > 0) setActiveId((cur) => cur ?? list[0]!.id);
    } catch {
      // Silent polls swallow errors; initial-load surfacing is handled
      // by the bootstrap effect below.
      if (!opts.silent) throw new Error('accounts fetch failed');
    }
  }, []);

  const recomputeMovers = useCallback((ticksRaw: PriceTick[]) => {
    lastTicksRef.current = ticksRaw;
    const tickMap = new Map<string, number>();
    for (const t of ticksRaw || []) {
      if (t?.symbol && t.bid && t.ask) tickMap.set(t.symbol.toUpperCase(), (t.bid + t.ask) / 2);
    }
    const out: MoverRow[] = TOP_MOVER_SYMBOLS.map((sym, i) => {
      const pq = publicRef.current[sym];
      const meta = MOVER_META[sym] ?? { name: sym, digits: 2 };
      const bars = dayOpenBarsRef.current[i] || [];
      const dayOpen = bars.length > 0 ? Number(bars[bars.length - 1]!.open) : NaN;
      const feedPrice = tickMap.get(sym);
      // Platform feed first (what clients actually trade on); public data
      // fills in whenever the feed has no tick, and always supplies the
      // instrument details (name, day range, sparkline).
      if (feedPrice != null && Number.isFinite(feedPrice)) {
        const pct = Number.isFinite(dayOpen) && dayOpen > 0
          ? ((feedPrice - dayOpen) / dayOpen) * 100
          : (pq?.changePct ?? NaN);
        return { symbol: sym, name: pq?.name ?? meta.name, price: feedPrice, pct,
          high: pq?.high ?? null, low: pq?.low ?? null, spark: pq?.spark ?? [],
          digits: pq?.digits ?? meta.digits, source: 'feed' };
      }
      return { symbol: sym, name: pq?.name ?? meta.name, price: pq?.price ?? NaN, pct: pq?.changePct ?? NaN,
        high: pq?.high ?? null, low: pq?.low ?? null, spark: pq?.spark ?? [],
        digits: pq?.digits ?? meta.digits, source: 'public' };
    });
    setMovers(out);
  }, []);

  // Public quotes: fetch on mount, then every 60s (server caches 60s too).
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const r = await fetch('/api/market-quotes');
        const d = (await r.json()) as { items?: PublicQuote[] };
        if (cancelled || !d.items) return;
        const map: Record<string, PublicQuote> = {};
        for (const q of d.items) map[q.symbol] = q;
        publicRef.current = map;
        recomputeMovers(lastTicksRef.current);
      } catch {
        // keep whatever we had
      }
    };
    void load();
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void load();
    }, 60_000);
    return () => { cancelled = true; clearInterval(t); };
  }, [recomputeMovers]);

  const refreshMoverTicks = useCallback(async () => {
    try {
      const ticksRaw = await api.get<PriceTick[]>('/instruments/prices/all');
      recomputeMovers(ticksRaw || []);
    } catch {
      // Silent — keep the last known prices on a transient failure.
    }
  }, [recomputeMovers]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [accs, b] = await Promise.all([
          api.get<{ items: AccountRow[] } | AccountRow[]>('/accounts'),
          api.get<{ banners: Banner[] }>('/banners', { page: 'dashboard' }).catch(() => ({ banners: [] as Banner[] })),
        ]);
        if (cancelled) return;
        const list: AccountRow[] = Array.isArray(accs) ? accs : (accs as { items: AccountRow[] }).items || [];
        setAccounts(list);
        if (list.length > 0) setActiveId((cur) => cur ?? list[0]!.id);
        setBanners(b.banners || []);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [ticksRaw, ...barsRaw] = await Promise.all([
          api.get<PriceTick[]>('/instruments/prices/all').catch(() => [] as PriceTick[]),
          ...TOP_MOVER_SYMBOLS.map((s) =>
            api.get<BarRow[]>(`/instruments/${s}/bars`, { resolution: '1D' }).catch(() => [] as BarRow[]),
          ),
        ]);
        if (cancelled) return;
        dayOpenBarsRef.current = barsRaw;
        recomputeMovers(ticksRaw || []);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [recomputeMovers]);

  // Background polling — keeps Total Balance, Open P/L, the account
  // card stats, and Top Daily Movers fresh while the dashboard is
  // visible. Both endpoints are cheap; /accounts recomputes equity
  // server-side from current Redis tick prices on every call.
  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshAccounts({ silent: true });
      void refreshMoverTicks();
    };
    const interval = setInterval(tick, 2000);
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) tick();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      cancelled = true;
      clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [refreshAccounts, refreshMoverTicks]);

  // ── Open trades across ALL accounts (the dashboard Trade section).
  // Fetched per account and merged; polled on its own 5s cadence (the
  // 2s account/price poll would multiply request volume by N accounts).
  const accountsRef = useRef<AccountRow[]>([]);
  accountsRef.current = accounts;
  const accountIdsKey = accounts.map((a) => a.id).join(',');

  const refreshTrades = useCallback(async () => {
    const accts = accountsRef.current;
    if (accts.length === 0) { setTrades([]); return; }
    const lists = await Promise.all(
      accts.map((a) =>
        api.get<PositionRow[]>('/positions/', { account_id: a.id, status: 'open' }).catch(() => [] as PositionRow[]),
      ),
    );
    const merged = lists.flat().sort((x, y) => (y.created_at || '').localeCompare(x.created_at || ''));
    setTrades(merged);
  }, []);

  useEffect(() => {
    if (!accountIdsKey) { setTrades([]); return; }
    void refreshTrades();
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshTrades();
    }, 5000);
    return () => clearInterval(t);
  }, [accountIdsKey, refreshTrades]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeId) || accounts[0] || null,
    [accounts, activeId],
  );

  // Aggregate stats for the DAG mockup top section. REAL accounts only —
  // demo balances / demo floating P&L never mix into these numbers.
  const realAccounts = accounts.filter((a) => !a.is_demo);
  const totalBalance = realAccounts.reduce((s, a) => s + (Number(a.balance) || 0), 0);
  const totalCredit = realAccounts.reduce((s, a) => s + (Number(a.credit) || 0), 0);
  const totalEquity = realAccounts.reduce((s, a) => s + (Number(a.equity) || 0), 0);
  // equity = balance + credit + floating P&L, so subtract credit too —
  // otherwise a bonus would show up as "unrealized profit".
  const todaysPnl = totalEquity - totalBalance - totalCredit;
  const todaysPnlPct = totalBalance > 0 ? (todaysPnl / totalBalance) * 100 : 0;
  const firstName = user?.first_name || (user?.email ? user.email.split('@')[0] : 'Trader');

  return (
    <div className="space-y-5 pb-8 w-full">
      {/* ── Greeting header — Crextio "Welcome in" treatment: big light
              charcoal greeting on the left; borderless big-number stats
              plus a time-tracker-style tick dial on the right. ── */}
      <div className="pt-2 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-6">
        <div>
          <h1 className="text-[clamp(1.75rem,4.5vw,2.625rem)] leading-tight font-light text-text-primary">
            Welcome back, <span className="font-normal">{firstName}</span>
          </h1>
          <p className="text-sm text-text-secondary mt-1.5">Trade. Earn. Level Up.</p>
        </div>

        {/* Stats strip — one aligned bar: three equal cells split by hairlines,
            the unrealized dial docked at the end. */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 220, damping: 26 }}
          className="flex items-center gap-3 xl:justify-end"
        >
          {/* Columns size to their own content instead of three forced equal
              thirds. With equal thirds a large balance could not fit its cell
              and, having nothing to clip it, painted straight over the next
              stat's icon — while the clock cell sat on unused slack. */}
          <div className="grid grid-cols-1 sm:grid-cols-[auto_auto_auto] max-w-full overflow-x-auto divide-y sm:divide-y-0 sm:divide-x divide-border-primary rounded-[22px] bg-bg-card ring-1 ring-[#E94E1B]/25 shadow-[0_22px_50px_-20px_rgba(233,78,27,0.55),0_6px_18px_-10px_rgba(233,78,27,0.35)] backdrop-blur">
            <div className="px-5 py-3.5 sm:px-6 min-w-0">
              <BigStat
                icon={<WalletIcon strokeWidth={1.9} />}
                value={<AnimatedMoney value={totalBalance} />}
                label={`Total Balance · ${realAccounts.length} ${realAccounts.length === 1 ? 'account' : 'accounts'}`}
                tone="brand"
              />
            </div>
            <div className="px-5 py-3.5 sm:px-6 min-w-0">
              <BigStat
                icon={todaysPnl >= 0 ? <TrendingUp strokeWidth={1.9} /> : <TrendingDown strokeWidth={1.9} />}
                value={<AnimatedMoney value={todaysPnl} signed />}
                label="Open P/L"
                tone={todaysPnl >= 0 ? 'up' : 'down'}
                pulse={todaysPnl !== 0}
              />
            </div>
            <div className="px-5 py-3.5 sm:px-6 min-w-0">
              <LocalClock />
            </div>
          </div>
          <TickDial
            pct={todaysPnlPct}
            caption="Unrealized"
          />
        </motion.div>
      </div>

      {/* Admin-managed banner strip — moved up here so the marketing
          message sits in the user's first view instead of being buried
          at the bottom of the dashboard. */}
      {banners.length > 0 && <BannerStrip banners={banners} />}

      {/* ── 3 quick-action shortcuts: Terminal · Wallet · AI Strategy
              Builder ── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
        <QuickAction
          icon={<LineChart size={22} className="text-crx-charcoal" strokeWidth={1.8} />}
          title="Terminal"
          subtitle="Open the trading terminal"
          onClick={() => {
            if (accounts.length === 0) {
              router.push('/trading/open-account');
              return;
            }
            const id = activeId || accounts[0]!.id;
            router.push(`/trading/terminal?account=${encodeURIComponent(id)}&view=chart`);
          }}
        />
        {/* Always visible — demo users are gated by the wallet page's
            own DemoLockGate rather than a hidden shortcut. */}
        <QuickAction
          icon={<WalletIcon size={22} className="text-crx-charcoal" strokeWidth={1.8} />}
          title="Wallet"
          subtitle="Deposit & Withdraw"
          onClick={() => router.push('/wallet')}
        />
        <QuickAction
          icon={<Bot size={22} className="text-crx-charcoal" strokeWidth={1.8} />}
          title="AI Strategy Builder"
          subtitle="Build & backtest strategies"
          onClick={() => router.push('/ai-strategies')}
        />
      </div>

      <AccountBalanceCard
        accounts={accounts}
        active={activeAccount}
        onChangeAccount={setActiveId}
        loading={loading}
      />
      <TradesSection trades={trades} accounts={accounts} />
      <TopMoversCard movers={movers} />
      <WorldMarketsMap />
    </div>
  );
}

/** Quick-action shortcut card: soft-orange icon chip, title/subtitle,
 *  charcoal circular arrow. */
