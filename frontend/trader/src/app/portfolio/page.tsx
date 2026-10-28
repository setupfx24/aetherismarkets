'use client';

import { Suspense, useState, useEffect, useCallback, useMemo } from 'react';

import Link from 'next/link';

import { useRouter, useSearchParams } from 'next/navigation';

import { clsx } from 'clsx';

import toast from 'react-hot-toast';

import { Button } from '@/components/ui/Button';


import { Tabs } from '@/components/ui/Tabs';

import DashboardShell from '@/components/layout/DashboardShell';

import TradingOverview from '@/components/profile/TradingOverview';

import { buildDashboardFromPortfolio } from '@/lib/trading-dashboard';

import api from '@/lib/api/client';

import { getDigits } from '@/lib/utils';

import { closeReasonLabel } from '@/lib/closeReason';

import { FileDown } from 'lucide-react';

import { downloadTradeStatementPdf } from '@/lib/pdf/tradeStatementPdf';



import {
  PortfolioSummary, PerformanceData, Trade, AccountOption,
  fmt, tradeExitLabel, parseAccountId, TF_TO_PERIOD, UUID_RE,
} from './_shared';
import { OverviewTab } from './OverviewTab';
import { HistoryTab } from './HistoryTab';

function PortfolioPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const queryKey = searchParams.toString();

  // Trading accounts for the scope dropdown — lets the user pick which
  // account's journal/history to view (or all combined) right on the page,
  // instead of relying on an ?account_id= deep link.
  const [accountOptions, setAccountOptions] = useState<AccountOption[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get<unknown>('/accounts');
        if (cancelled) return;
        const raw = Array.isArray(res) ? res : ((res as { items?: unknown[] })?.items ?? []);
        setAccountOptions(
          (raw as Record<string, unknown>[]).map((a) => ({
            id: String(a.id),
            account_number: String(a.account_number ?? '').trim(),
            is_demo: Boolean(a.is_demo),
          })),
        );
      } catch {
        /* dropdown simply stays hidden */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const onPickAccount = (id: string) => {
    const params = new URLSearchParams(queryKey);
    if (id) {
      const acc = accountOptions.find((a) => a.id === id);
      params.set('account_id', id);
      if (acc?.account_number) params.set('account_no', acc.account_number);
      else params.delete('account_no');
    } else {
      params.delete('account_id');
      params.delete('account_no');
    }
    const qs = params.toString();
    router.replace(qs ? `/portfolio?${qs}` : '/portfolio', { scroll: false });
  };

  // Accept both `account_id` (canonical) and the shorter `account` that the
  // account cards / terminal links use.
  const validAccountId = useMemo(() => {
    const q = new URLSearchParams(queryKey);
    return parseAccountId(q.get('account_id') ?? q.get('account'));
  }, [queryKey]);

  const accountNoLabel = useMemo(() => {
    const v = new URLSearchParams(queryKey).get('account_no');
    if (v?.trim()) return v.trim();
    return accountOptions.find((a) => a.id === validAccountId)?.account_number ?? '';
  }, [queryKey, accountOptions, validAccountId]);

  // Portfolio is now always all-time. The timeframe selector was removed
  // from the UI per client direction — `tf` stays as a const reference so
  // the existing TF_TO_PERIOD lookup keeps compiling. If we ever bring the
  // selector back, swap this back to useState('1M').
  const tf = 'All';

  const [tab, setTab] = useState('overview');

  const [page, setPage] = useState(1);



  const [summary, setSummary] = useState<PortfolioSummary | null>(null);

  const [performance, setPerformance] = useState<PerformanceData | null>(null);

  const [trades, setTrades] = useState<Trade[]>([]);

  const [totalPages, setTotalPages] = useState(1);

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState<string | null>(null);

  const [pdfExporting, setPdfExporting] = useState(false);



  const [allTrades, setAllTrades] = useState<Trade[]>([]);

  const fetchData = useCallback(async () => {

    try {

      setLoading(true);

      setError(null);

      const period = TF_TO_PERIOD[tf] || 'all';

      const summaryParams: Record<string, string> | undefined = validAccountId

        ? { account_id: validAccountId }

        : undefined;

      const perfParams: Record<string, string> = { period };

      if (validAccountId) perfParams.account_id = validAccountId;

      const tradeParams: Record<string, string> = { page: '1', per_page: '200' };

      if (validAccountId) tradeParams.account_id = validAccountId;

      const [sumRes, perfRes, tradesRes] = await Promise.all([

        api.get<PortfolioSummary>('/portfolio/summary', summaryParams),

        api.get<PerformanceData>('/portfolio/performance', perfParams),

        api.get<{ items: Trade[] }>('/portfolio/trades', tradeParams),

      ]);

      setSummary(sumRes);

      setPerformance(perfRes);

      setAllTrades(tradesRes.items ?? []);

    } catch (err: unknown) {

      const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : 'Failed to load portfolio';

      setError(msg);

      toast.error(msg);

    } finally {

      setLoading(false);

    }

  }, [tf, validAccountId]);



  const fetchTrades = useCallback(async (p: number) => {

    try {

      const params: Record<string, string> = { page: String(p), per_page: '10' };

      if (validAccountId) params.account_id = validAccountId;

      const res = await api.get<{ items: Trade[]; total: number; pages: number }>(

        '/portfolio/trades',

        params,

      );

      setTrades(res.items ?? []);

      setTotalPages(res.pages ?? 1);

    } catch (err: unknown) {

      toast.error(err instanceof Error ? err.message : 'Failed to load trades');

    }

  }, [validAccountId]);



  const handleDownloadTradeStatementPdf = useCallback(async () => {

    setPdfExporting(true);

    try {

      const all: Trade[] = [];

      let p = 1;

      let pages = 1;

      const perPage = 200;

      do {

        const params: Record<string, string> = {

          page: String(p),

          per_page: String(perPage),

        };

        if (validAccountId) params.account_id = validAccountId;

        const res = await api.get<{ items: Trade[]; pages: number }>(

          '/portfolio/trades',

          params,

        );

        all.push(...(res.items ?? []));

        pages = Math.max(1, res.pages ?? 1);

        p += 1;

      } while (p <= pages && p <= 50);

      if (all.length === 0) {

        toast.error('No trades to export');

        return;

      }

      await downloadTradeStatementPdf(

        all.map((t) => ({

          close_time: t.close_time,

          open_time: t.open_time ?? t.opened_at,

          opened_at: t.opened_at,

          symbol: t.symbol,

          side: t.side,

          lots: t.lots,

          open_price: t.open_price ?? t.entry_price,

          close_price: t.close_price ?? t.exit_price,

          entry_price: t.entry_price,

          exit_price: t.exit_price,

          pnl: t.pnl,

          close_reason: t.close_reason,

          commission: t.commission,

          swap: t.swap,

        })),

      );

      toast.success('Statement PDF downloaded');

    } catch (err: unknown) {

      toast.error(err instanceof Error ? err.message : 'Could not create PDF');

    } finally {

      setPdfExporting(false);

    }

  }, [validAccountId]);



  const rawAccountParam = useMemo(() => { const q = new URLSearchParams(queryKey); return q.get('account_id') ?? q.get('account'); }, [queryKey]);

  const invalidAccountParam = Boolean(rawAccountParam && !validAccountId);

  useEffect(() => {

    const t = new URLSearchParams(queryKey).get('tab');

    if (t === 'overview' || t === 'history') {

      setTab(t);

    } else {

      setTab('overview');

    }

  }, [queryKey]);

  useEffect(() => {

    setPage(1);

  }, [validAccountId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  useEffect(() => { if (tab === 'history') fetchTrades(page); }, [tab, page, fetchTrades]);



  const holdings = summary?.holdings ?? [];

  const dashboardData = useMemo(() => {
    if (!summary) return null;
    const lotsOpen = (summary.holdings ?? []).reduce((a, h) => a + (Number(h.lots) || 0), 0);
    const equity = Number(summary.total_equity) || 0;
    const balance = Number(summary.total_balance) || 0;
    // Approx: each open lot blocks ~$1000 margin (100:1 leverage on ~$100k notional).
    // Replace with real per-position margin once backend exposes it.
    const approxUsedMargin = Math.min(equity, lotsOpen * 1000);
    const freeMargin = Math.max(0, equity - approxUsedMargin);
    const marginLevel =
      approxUsedMargin > 0 ? `${((equity / approxUsedMargin) * 100).toFixed(1)}%` : null;
    const periodKey = TF_TO_PERIOD[tf] || 'all';
    const periodPnl =
      periodKey === '1m' ? summary.pnl_breakdown?.this_month ?? 0 :
      periodKey === 'all' ? summary.pnl_breakdown?.all_time ?? 0 :
      summary.pnl_breakdown?.this_month ?? 0;
    return buildDashboardFromPortfolio({
      balance,
      equity,
      allTimePnl: summary.pnl_breakdown?.all_time ?? 0,
      lotsFromOpenPositions: lotsOpen,
      periodPnl,
      winRateFallback: performance?.stats?.win_rate ?? 0,
      sharpeRatio: performance?.stats?.sharpe_ratio ?? 0,
      trades: allTrades,
      equityCurve: performance?.equity_curve ?? [],
      freeMargin,
      usedMargin: approxUsedMargin,
      marginLevel,
      currency: 'USD',
    });
  }, [summary, performance, allTrades, tf]);

  const tabs = [

    { id: 'overview', label: 'Open positions', count: holdings.length },

    { id: 'history', label: 'Trade history' },

  ];



  if (loading) {

    return (

      <DashboardShell mainClassName="flex items-center justify-center bg-bg-base">
        <div className="flex flex-col items-center gap-3 py-12">
          <div className="w-8 h-8 border-2 border-[#E94E1B] border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-[#888]">Loading portfolio...</span>
        </div>
      </DashboardShell>

    );

  }



  if (error) {

    return (

      <DashboardShell mainClassName="flex items-center justify-center bg-bg-base">
        <div className="text-center space-y-3 py-12">
          <p className="text-red-400 text-sm">{error}</p>
          <Button variant="outline" size="sm" onClick={fetchData}>
            Retry
          </Button>
        </div>
      </DashboardShell>

    );

  }






  return (

    <DashboardShell>
      <div className="page-main space-y-4 sm:space-y-6 text-text-primary">

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[clamp(1.5rem,3vw,2rem)] font-semibold tracking-tight text-text-primary">Portfolio</h2>
            <p className="mt-0.5 text-sm text-text-secondary">
              {validAccountId
                ? `Account ${accountNoLabel ? `#${accountNoLabel}` : validAccountId.slice(0, 8) + '…'} — equity, journal and trade history`
                : 'All accounts combined — equity, journal and trade history'}
            </p>
          </div>
          {accountOptions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Portfolio scope">
              {[{ id: '', label: 'All accounts', is_demo: false }, ...accountOptions.map((a) => ({ id: a.id, label: a.account_number || a.id.slice(0, 8), is_demo: a.is_demo }))].map((opt) => {
                const active = (validAccountId ?? '') === opt.id;
                return (
                  <button
                    key={opt.id || 'all'}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onPickAccount(opt.id)}
                    className={clsx(
                      'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors',
                      active
                        ? 'border-crx-charcoal bg-crx-charcoal text-crx-charcoal-ink'
                        : 'border-border-primary bg-crx-pill text-text-secondary hover:text-text-primary hover:bg-bg-hover',
                    )}
                  >
                    {opt.id ? (
                      <span className={clsx('rounded px-1 py-px text-[9px] font-bold uppercase tracking-wider', active ? 'bg-white/15 text-current' : opt.is_demo ? 'bg-amber-500/15 text-amber-600' : 'bg-[#E94E1B]/12 text-[#C73E11]')}>
                        {opt.is_demo ? 'Demo' : 'Live'}
                      </span>
                    ) : null}
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {invalidAccountParam ? (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-text-primary">
            Invalid account id in the URL — showing your full portfolio.{' '}
            <Link href="/portfolio" className="font-semibold text-[#E94E1B] underline underline-offset-2 hover:text-[#C73E11]">
              Reset
            </Link>
          </div>
        ) : null}

        {/* Timeframe selector retired — portfolio always shows all-time data
            (per client decision). The TIMEFRAMES + setTf scaffolding stays
            in place behind the scenes (forced to 'All') so re-introducing
            per-period stats later is a one-component change. */}

        {dashboardData ? <TradingOverview data={dashboardData} /> : null}

        <div className="emboss-divider" />



        <Tabs tabs={tabs} active={tab} onChange={setTab} />



        {tab === 'overview' && (
          <OverviewTab
            holdings={holdings}
          />
        )}



        {tab === 'history' && (
          <HistoryTab
            handleDownloadTradeStatementPdf={handleDownloadTradeStatementPdf}
            loading={loading}
            page={page}
            pdfExporting={pdfExporting}
            setPage={setPage}
            totalPages={totalPages}
            trades={trades}
          />
        )}

      </div>

    </DashboardShell>

  );

}

export default function PortfolioPage() {
  return (
    <Suspense
      fallback={(
        <DashboardShell mainClassName="flex items-center justify-center bg-bg-base">
          <div className="flex flex-col items-center gap-3 py-12">
            <div className="w-8 h-8 border-2 border-[#E94E1B] border-t-transparent rounded-full animate-spin" />
            <span className="text-sm text-[#888]">Loading portfolio...</span>
          </div>
        </DashboardShell>
      )}
    >
      <PortfolioPageContent />
    </Suspense>
  );
}
