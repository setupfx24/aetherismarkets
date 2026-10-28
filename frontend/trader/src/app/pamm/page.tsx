'use client';

import { useState, useEffect, useCallback } from 'react';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import DashboardShell from '@/components/layout/DashboardShell';
import DemoLockGate from '@/components/demo/DemoLockGate';
import Modal from '@/components/ui/Modal';
import { useAuthStore } from '@/stores/authStore';
import api from '@/lib/api/client';
import { formatNumber as fmt } from '@/lib/formatters';
import {
  TrendingUp, Users, DollarSign, AlertCircle, BarChart2,
  Wallet, Clock, CheckCircle, Info,
} from 'lucide-react';


import {
  MammPammAccount, MyAllocation, AllocationSummary, MasterInvestor,
  MonthlyRow, MasterPerformance, MyProvider, TradingAccount, Tab,
} from './_shared';
import { TypeBadge, PnlText, Spinner, TradeRow } from './_components';
import { BrowseTab } from './BrowseTab';
import { InvestmentsTab } from './InvestmentsTab';
import { ApplyTab } from './ApplyTab';
import { DashboardTab } from './DashboardTab';

export default function PammPage() {
  const isDemo = useAuthStore((s) => s.user?.is_demo);
  const [activeTab, setActiveTab] = useState<Tab>('browse');

  // Browse
  const [accounts, setAccounts] = useState<MammPammAccount[]>([]);
  const [browseLoading, setBrowseLoading] = useState(true);
  const [browseError, setBrowseError] = useState<string | null>(null);

  // My Investments
  const [allocations, setAllocations] = useState<MyAllocation[]>([]);
  const [summary, setSummary] = useState<AllocationSummary | null>(null);
  const [allocLoading, setAllocLoading] = useState(false);
  const [withdrawTarget, setWithdrawTarget] = useState<MyAllocation | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [expandedAlloc, setExpandedAlloc] = useState<string | null>(null);
  const [allocTrades, setAllocTrades] = useState<Record<string, { open_trades: any[]; closed_trades: any[]; your_ratio_pct: number }>>({});
  const [tradesLoading, setTradesLoading] = useState<string | null>(null);

  const toggleAllocTrades = async (alloc: MyAllocation) => {
    if (expandedAlloc === alloc.id) {
      setExpandedAlloc(null);
      return;
    }
    setExpandedAlloc(alloc.id);
    if (alloc.master_type !== 'pamm') return; // only PAMM has master trades view
    if (allocTrades[alloc.id]) return; // cached
    setTradesLoading(alloc.id);
    try {
      const res = await api.get<{ open_trades: any[]; closed_trades: any[]; your_ratio_pct: number }>(
        `/social/pamm/${alloc.id}/trades`,
      );
      setAllocTrades((prev) => ({ ...prev, [alloc.id]: res }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load trades');
    } finally {
      setTradesLoading(null);
    }
  };

  // My Dashboard
  const [performance, setPerformance] = useState<MasterPerformance | null>(null);
  const [investors, setInvestors] = useState<MasterInvestor[]>([]);
  const [dashLoading, setDashLoading] = useState(false);

  // Provider / apply
  const [myProvider, setMyProvider] = useState<MyProvider | null>(null);
  const [providerChecked, setProviderChecked] = useState(false);
  const [applying, setApplying] = useState(false);

  // Refill modal
  const [refillTarget, setRefillTarget] = useState<MyAllocation | null>(null);
  const [refillAmount, setRefillAmount] = useState('');
  const [refilling, setRefilling] = useState(false);

  // Invest modal
  const [investTarget, setInvestTarget] = useState<MammPammAccount | null>(null);
  const [liveAccounts, setLiveAccounts] = useState<TradingAccount[]>([]);
  const [investAccount, setInvestAccount] = useState('');
  const [investAmount, setInvestAmount] = useState('');
  const [investScaling, setInvestScaling] = useState('100');
  const [investing, setInvesting] = useState(false);
  const [walletBalance, setWalletBalance] = useState(0);

  // Apply form state
  const [applyAccount, setApplyAccount] = useState('');
  // PAMM page applies only for PAMM manager type; MAM applications live in /social.
  const applyType = 'pamm' as const;
  const [applyFee, setApplyFee] = useState('20');
  const [applyMgmtFee, setApplyMgmtFee] = useState('0');
  const [applyMinInv, setApplyMinInv] = useState('100');
  const [applyMaxInv, setApplyMaxInv] = useState('100');
  const [applyDesc, setApplyDesc] = useState('');

  // ─── Data fetchers ─────────────────────────────────────────────────────────

  const fetchBrowse = useCallback(async () => {
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const res = await api.get<{ items: MammPammAccount[] }>('/social/mamm-pamm');
      setAccounts(res.items ?? []);
    } catch (err: unknown) {
      setBrowseError(err instanceof Error ? err.message : 'Failed to load managed accounts');
    } finally {
      setBrowseLoading(false);
    }
  }, []);

  const fetchAllocations = useCallback(async () => {
    setAllocLoading(true);
    try {
      const res = await api.get<{ items: MyAllocation[]; summary: AllocationSummary }>('/social/my-allocations');
      setAllocations(res.items ?? []);
      setSummary(res.summary ?? null);
    } catch {
      // empty state
    } finally {
      setAllocLoading(false);
    }
  }, []);

  const fetchDashboard = useCallback(async () => {
    setDashLoading(true);
    try {
      const [perfRes, invRes] = await Promise.all([
        api.get<MasterPerformance>('/social/master-performance'),
        api.get<{ investors: MasterInvestor[] }>('/social/master-investors'),
      ]);
      setPerformance(perfRes);
      setInvestors(invRes.investors ?? []);
    } catch {
      setPerformance(null);
    } finally {
      setDashLoading(false);
    }
  }, []);

  const fetchProvider = useCallback(async () => {
    try {
      // PAMM page shows only the user's PAMM manager application — MAM lives on /social.
      const res = await api.get<MyProvider>('/social/my-provider?master_type=pamm');
      setMyProvider(res);
    } catch {
      setMyProvider(null);
    } finally {
      setProviderChecked(true);
    }
  }, []);

  const fetchLiveAccounts = useCallback(async () => {
    try {
      const res = await api.get<{ items: TradingAccount[] }>('/accounts');
      const live = (res.items || []).filter((a) => !a.is_demo);
      setLiveAccounts(live);
      if (live.length > 0) {
        setInvestAccount(live[0]!.id);
        setApplyAccount(live[0]!.id);
      }
    } catch {}
  }, []);

  const fetchWallet = useCallback(async () => {
    try {
      const s = await api.get<{ main_wallet_balance?: number }>('/wallet/summary');
      setWalletBalance(Number(s.main_wallet_balance) || 0);
    } catch { setWalletBalance(0); }
  }, []);

  useEffect(() => {
    fetchBrowse();
    fetchProvider();
    fetchLiveAccounts();
    fetchWallet();
    // The top summary cards ("My PAMM Investments" / "Total Profit") are
    // always visible — above the tabs — so their data must load on mount,
    // not only when the "My Investments" tab is opened. Without this they
    // read a null summary and show $0.00 / In 0 Accounts even when the user
    // has active allocations.
    fetchAllocations();
  }, [fetchBrowse, fetchProvider, fetchLiveAccounts, fetchWallet, fetchAllocations]);

  useEffect(() => {
    if (activeTab === 'investments') fetchAllocations();
    if (activeTab === 'dashboard') fetchDashboard();
  }, [activeTab, fetchAllocations, fetchDashboard]);

  // ─── Handlers ──────────────────────────────────────────────────────────────

  const openInvest = (a: MammPammAccount) => {
    setInvestTarget(a);
    setInvestAmount(String(a.min_investment));
    setInvestScaling('100');
    if (liveAccounts.length > 0) setInvestAccount(liveAccounts[0]!.id);
  };

  const submitInvest = async () => {
    if (!investTarget) return;
    const amount = parseFloat(investAmount);
    if (!investAccount || isNaN(amount) || amount <= 0) { toast.error('Enter a valid amount'); return; }
    if (amount < investTarget.min_investment) { toast.error(`Minimum investment is $${investTarget.min_investment}`); return; }
    if (amount > walletBalance) { toast.error('Insufficient wallet balance'); return; }
    setInvesting(true);
    try {
      const params = new URLSearchParams({ account_id: investAccount, amount: investAmount });
      if (investTarget.master_type === 'mamm') {
        const s = parseFloat(investScaling);
        if (isNaN(s) || s < 1 || s > 500) { toast.error('Volume scaling must be 1–500'); setInvesting(false); return; }
        params.set('volume_scaling_pct', investScaling);
      }
      const res = await api.post<{ top_up?: number }>(`/social/mamm-pamm/${investTarget.id}/invest?${params.toString()}`, {});
      toast.success(res?.top_up ? `Top-up of $${res.top_up.toFixed(2)} added!` : 'Investment started! Amount deducted from wallet.');
      setInvestTarget(null);
      fetchBrowse();
      fetchWallet();
      if (activeTab === 'investments') fetchAllocations();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to invest');
    } finally {
      setInvesting(false);
    }
  };

  const submitWithdraw = async () => {
    if (!withdrawTarget) return;
    setWithdrawing(true);
    try {
      const res = await api.delete<{ returned_to_wallet?: number }>(`/social/mamm-pamm/${withdrawTarget.id}/withdraw`);
      const returned = res?.returned_to_wallet;
      toast.success(returned != null ? `$${returned.toFixed(2)} returned to wallet` : 'Withdrawal complete');
      setWithdrawTarget(null);
      fetchAllocations();
      fetchWallet();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to withdraw');
    } finally {
      setWithdrawing(false);
    }
  };

  const openRefill = (a: MyAllocation) => {
    setRefillTarget(a);
    setRefillAmount('');
    fetchWallet();
  };

  const submitRefill = async () => {
    if (!refillTarget) return;
    const amt = parseFloat(refillAmount);
    if (!amt || amt <= 0) { toast.error('Enter a valid amount'); return; }
    if (amt > walletBalance) { toast.error('Insufficient wallet balance'); return; }
    setRefilling(true);
    try {
      const acctId = liveAccounts[0]?.id;
      if (!acctId) { toast.error('No trading account found'); setRefilling(false); return; }
      await api.post(`/social/mamm-pamm/${refillTarget.master_id}/invest?account_id=${acctId}&amount=${amt}`, {});
      toast.success(`Added $${amt.toFixed(2)} to ${refillTarget.manager_name}`);
      setRefillTarget(null);
      fetchAllocations();
      fetchWallet();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Refill failed');
    } finally {
      setRefilling(false);
    }
  };

  const submitApply = async () => {
    // Client-side validation mirroring the API limits — a friendly message
    // instead of the server's raw "Input should be less than or equal to 10".
    const perf = parseFloat(applyFee);
    const mgmt = parseFloat(applyMgmtFee);
    if (!Number.isFinite(perf) || perf < 0 || perf > 50) {
      toast.error('Performance fee must be between 0 and 50%');
      return;
    }
    if (!Number.isFinite(mgmt) || mgmt < 0 || mgmt > 10) {
      toast.error('Management fee must be between 0 and 10% (charged yearly on invested capital)');
      return;
    }
    setApplying(true);
    try {
      // Server auto-creates a dedicated master trading account (PM/MM prefix)
      // inside become_provider — no need to pre-create or pick one here.
      const params = new URLSearchParams({
        master_type: applyType,
        performance_fee_pct: applyFee,
        management_fee_pct: applyMgmtFee,
        min_investment: applyMinInv,
        max_investors: applyMaxInv,
        ...(applyDesc ? { description: applyDesc } : {}),
      });
      const res = await api.post<{ account_number?: string }>(
        `/social/become-provider?${params.toString()}`,
        {},
      );
      toast.success(
        res?.account_number
          ? `Application submitted — master account ${res.account_number} created`
          : 'Application submitted for review',
      );
      fetchProvider();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to submit');
    } finally {
      setApplying(false);
    }
  };

  const TABS: { id: Tab; label: string }[] = [
    { id: 'browse', label: 'Browse' },
    { id: 'investments', label: 'My Investments' },
    { id: 'apply', label: 'Become Manager' },
    { id: 'dashboard', label: 'My Dashboard' },
  ];

  // ─── Render ─────────────────────────────────────────────────────────────────

  if (isDemo) {
    return (
      <DashboardShell>
        <DemoLockGate
          feature="PAMM"
          description="Managed-account investing is only available on real trading accounts. Register a live account to allocate funds to a manager."
        >
          <></>
        </DemoLockGate>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell>
      <div className="space-y-6">

        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-text-primary">PAMM Accounts</h1>
          <p className="text-sm text-text-secondary mt-0.5">Choose a PAMM account to copy trade and grow your profits.</p>
        </div>

        {/* ── Top stat cards — clean Vantage style ── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* My PAMM Investments */}
          <div className="rounded-2xl p-5 bg-bg-card border border-border-primary">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#FCE6DD] flex items-center justify-center shrink-0">
                <Users size={20} className="text-[#E94E1B]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] uppercase tracking-wide font-semibold text-text-tertiary">My PAMM Investments</p>
                <p className="text-xl font-bold mt-1 font-mono tabular-nums text-text-primary">
                  ${(summary?.total_invested ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <p className="text-[11px] mt-1 text-text-secondary">In {allocations.length} {allocations.length === 1 ? 'Account' : 'Accounts'}</p>
              </div>
            </div>
          </div>

          {/* Total Profit — value/ROI stays green/red */}
          <div className="rounded-2xl p-5 bg-bg-card border border-border-primary">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#FCE6DD] flex items-center justify-center shrink-0">
                <TrendingUp size={20} className="text-[#E94E1B]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] uppercase tracking-wide font-semibold text-text-tertiary">Total Profit (All PAMM)</p>
                <p className="text-xl font-bold mt-1 font-mono tabular-nums text-text-primary">
                  ${(summary?.total_pnl ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <p className={clsx('text-[11px] mt-1 font-semibold', (summary?.overall_pnl_pct ?? 0) >= 0 ? 'text-emerald-600' : 'text-red-600')}>
                  {(summary?.overall_pnl_pct ?? 0) >= 0 ? '+' : ''}{(summary?.overall_pnl_pct ?? 0).toFixed(2)}% Overall ROI
                </p>
              </div>
            </div>
          </div>

          {/* Available Balance */}
          <div className="rounded-2xl p-5 bg-bg-card border border-border-primary">
            <div className="flex items-start gap-3 mb-3">
              <div className="w-11 h-11 rounded-xl bg-[#FCE6DD] flex items-center justify-center shrink-0">
                <Wallet size={20} className="text-[#E94E1B]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] uppercase tracking-wide font-semibold text-text-tertiary">Available Balance</p>
                <p className="text-xl font-bold mt-1 font-mono tabular-nums text-text-primary">
                  ${walletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => { setActiveTab('browse'); }}
              className="w-full py-2 rounded-lg bg-[#E94E1B] hover:bg-[#C73E11] text-white text-xs font-bold transition-colors"
            >
              Invest Now
            </button>
          </div>

          {/* Total PAMM Accounts */}
          <div className="rounded-2xl p-5 bg-bg-card border border-border-primary">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#FCE6DD] flex items-center justify-center shrink-0">
                <BarChart2 size={20} className="text-[#E94E1B]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] uppercase tracking-wide font-semibold text-text-tertiary">Total PAMM Accounts</p>
                <p className="text-2xl font-bold mt-1 font-mono tabular-nums text-text-primary">{accounts.length}</p>
                <p className="text-[11px] mt-1 text-text-secondary">Active PAMM Accounts</p>
              </div>
            </div>
          </div>
        </div>

        {/* ── Top 4 Featured PAM Accounts (sorted by ROI desc) ── */}
        {accounts.length > 0 && (
          <div>
            <div className="flex items-baseline justify-between gap-2 mb-3">
              <h2 className="text-lg font-bold text-text-primary">Top PAMM Accounts</h2>
              <p className="text-[11px] text-text-tertiary">Sorted by ROI (High to Low)</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[...accounts]
                .sort((a, b) => b.total_return_pct - a.total_return_pct)
                .slice(0, 4)
                .map((a, idx) => {
                  const rank = idx + 1;
                  const rankColors: Record<number, string> = {
                    1: 'bg-amber-400 text-amber-950',
                    2: 'bg-slate-300 text-slate-900',
                    3: 'bg-orange-400 text-orange-950',
                    4: 'bg-purple-400 text-purple-950',
                  };
                  // Style label derived from master_type.
                  const styleLabel =
                    a.master_type === 'pamm' ? 'PAMM Manager'
                    : a.master_type === 'mam' ? 'Trade Master'
                    : 'Signal Provider';
                  const aum = a.aum || 0;
                  const totalReturnUsd = aum * (a.total_return_pct / 100);
                  return (
                    <div
                      key={a.id}
                      className="relative rounded-2xl p-5 bg-bg-card border border-border-primary flex flex-col"
                    >
                      {/* Rank badge */}
                      <div className={clsx('absolute top-3 left-3 w-7 h-7 rounded-md flex items-center justify-center text-xs font-bold', rankColors[rank])}>
                        {rank}
                      </div>
                      {/* Active status pill (top right) */}
                      <div className="absolute top-3 right-3 inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        Active
                      </div>

                      {/* Name + style — avatar skipped per client direction */}
                      <div className="mt-8 text-center">
                        <p className="text-base font-bold text-text-primary truncate">{a.manager_name}</p>
                        <p className="text-[11px] text-text-secondary mt-0.5">{styleLabel}</p>
                      </div>

                      {/* ROI + Total Return (Total Return = AUM × ROI%) */}
                      <div className="mt-4 grid grid-cols-2 gap-2 text-center">
                        <div>
                          <p className="text-[10px] uppercase tracking-wide text-text-tertiary">ROI (All Time)</p>
                          <p className={clsx(
                            'text-sm font-bold font-mono tabular-nums mt-0.5',
                            a.total_return_pct >= 0 ? 'text-emerald-600' : 'text-red-600',
                          )}>
                            {a.total_return_pct >= 0 ? '+' : ''}{a.total_return_pct.toFixed(2)}%
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] uppercase tracking-wide text-text-tertiary">Total Return</p>
                          <p className="text-sm font-bold text-text-primary font-mono tabular-nums mt-0.5">
                            ${totalReturnUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                          </p>
                        </div>
                      </div>

                      {/* Stats grid — real numbers from backend */}
                      <div className="mt-4 space-y-1.5 text-[11px]">
                        <div className="flex items-center justify-between">
                          <span className="text-text-tertiary">Max Drawdown</span>
                          <span className="text-text-primary font-mono tabular-nums">{a.max_drawdown_pct.toFixed(2)}%</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-text-tertiary">Win Rate</span>
                          <span className="text-text-primary font-mono tabular-nums">
                            {a.total_trades > 0 ? `${a.win_rate.toFixed(0)}%` : 'No trades yet'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-text-tertiary">AUM</span>
                          <span className="text-text-primary font-mono tabular-nums">
                            ${aum.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-text-tertiary">Investors</span>
                          <span className="text-text-primary font-mono tabular-nums">{a.active_investors}</span>
                        </div>
                      </div>

                      {/* CTA */}
                      <button
                        type="button"
                        onClick={() => openInvest(a)}
                        className="mt-4 w-full py-2.5 rounded-lg bg-[#E94E1B] hover:bg-[#C73E11] text-white text-xs font-bold transition-colors"
                      >
                        View Details &amp; Invest
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {/* Tab bar */}
        <div className="flex gap-1 p-1 rounded-xl bg-bg-secondary border border-border-primary">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={clsx(
                'flex-1 py-2 text-xs font-semibold rounded-lg transition-colors',
                activeTab === t.id
                  ? 'bg-accent text-white'
                  : 'text-text-secondary hover:text-text-primary hover:bg-bg-hover',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* ── Browse ── */}
        {activeTab === 'browse' && (
          <BrowseTab
            accounts={accounts}
            browseError={browseError}
            browseLoading={browseLoading}
            fetchBrowse={fetchBrowse}
            openInvest={openInvest}
          />
        )}

        {/* ── My Investments ── */}
        {activeTab === 'investments' && (
          <InvestmentsTab
            allocLoading={allocLoading}
            allocTrades={allocTrades}
            allocations={allocations}
            expandedAlloc={expandedAlloc}
            openRefill={openRefill}
            setActiveTab={setActiveTab}
            setWithdrawTarget={setWithdrawTarget}
            summary={summary}
            toggleAllocTrades={toggleAllocTrades}
            tradesLoading={tradesLoading}
          />
        )}

        {/* ── Become Manager ── */}
        {activeTab === 'apply' && (
          <ApplyTab
            applyDesc={applyDesc}
            applyFee={applyFee}
            applyMaxInv={applyMaxInv}
            applyMgmtFee={applyMgmtFee}
            applyMinInv={applyMinInv}
            applyType={applyType}
            applying={applying}
            liveAccounts={liveAccounts}
            myProvider={myProvider}
            performance={performance}
            providerChecked={providerChecked}
            setActiveTab={setActiveTab}
            setApplyDesc={setApplyDesc}
            setApplyFee={setApplyFee}
            setApplyMaxInv={setApplyMaxInv}
            setApplyMgmtFee={setApplyMgmtFee}
            setApplyMinInv={setApplyMinInv}
            submitApply={submitApply}
          />
        )}

        {/* ── My Dashboard ── */}
        {activeTab === 'dashboard' && (
          <DashboardTab
            dashLoading={dashLoading}
            investors={investors}
            performance={performance}
            setActiveTab={setActiveTab}
          />
        )}

      </div>

      {/* Invest Modal */}
      <Modal
        open={!!investTarget}
        onClose={() => { if (!investing) setInvestTarget(null); }}
        title={investTarget ? `Invest with ${investTarget.manager_name}` : ''}
        width="sm"
      >
        {investTarget && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <TypeBadge type={investTarget.master_type} />
              <span className="text-xs text-text-tertiary">Min: ${investTarget.min_investment.toLocaleString()}</span>
            </div>

            {/* Wallet balance card */}
            <div className="rounded-lg border border-accent/30 bg-bg-secondary p-3 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">From Main Wallet</div>
                <div className="text-lg font-bold text-[#E94E1B] font-mono tabular-nums">${walletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
              </div>
              <button type="button" onClick={() => setInvestAmount(String(Math.max(0, walletBalance)))} className="text-xs font-bold text-[#E94E1B] hover:underline">Max</button>
            </div>

            <div className="rounded-lg border border-border-primary bg-bg-secondary p-3 text-[11px] text-text-tertiary">
              A dedicated investment account will be auto-created for you. Your copied trades will appear there.
            </div>

            <div>
              <label className="block text-xs text-text-secondary mb-1.5">Investment Amount ($)</label>
              <input
                type="number"
                min={investTarget.min_investment}
                max={walletBalance}
                step="0.01"
                value={investAmount}
                onChange={(e) => setInvestAmount(e.target.value)}
                className="w-full bg-bg-secondary border border-border-primary rounded-lg px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:border-accent/50"
              />
            </div>

            {investTarget.master_type === 'mamm' && (
              <div>
                <label className="block text-xs text-text-secondary mb-1.5">Volume Scaling %</label>
                <input
                  type="number" min="1" max="500" step="1"
                  value={investScaling}
                  onChange={(e) => setInvestScaling(e.target.value)}
                  className="w-full bg-bg-secondary border border-border-primary rounded-lg px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:border-accent/50"
                />
                <p className="text-[10px] text-text-tertiary mt-1">100 = proportional share · 200 = 2× leverage</p>
              </div>
            )}

            <div className="rounded-lg bg-bg-secondary border border-border-primary p-3 text-[11px] text-text-tertiary">
              Performance fee: <span className="text-text-primary">{investTarget.performance_fee_pct}%</span> · Slots left: <span className="text-text-primary">{investTarget.slots_available}</span>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setInvestTarget(null)}
                disabled={investing}
                className="flex-1 py-2.5 rounded-lg border border-border-primary text-xs text-text-secondary hover:text-text-primary hover:border-border-secondary transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submitInvest}
                disabled={investing}
                className="flex-1 py-2.5 rounded-lg bg-[#E94E1B] text-white text-xs font-bold hover:bg-[#C73E11] disabled:opacity-50 transition-colors"
              >
                {investing ? 'Investing…' : 'Confirm Invest'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Withdraw Modal */}
      <Modal
        open={!!withdrawTarget}
        onClose={() => { if (!withdrawing) setWithdrawTarget(null); }}
        title="Withdraw Investment"
        width="sm"
      >
        {withdrawTarget && (
          <div className="space-y-4">
            <div className="rounded-lg bg-bg-secondary border border-border-primary p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-text-tertiary">Manager</span>
                <span className="text-text-primary font-medium">{withdrawTarget.manager_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-tertiary">Invested</span>
                <span className="text-text-primary">${fmt(withdrawTarget.allocation_amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-tertiary">Total P&L</span>
                <span><PnlText value={withdrawTarget.total_pnl} /></span>
              </div>
            </div>

            <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-yellow-500/[0.08] border border-yellow-500/20 text-[11px] text-yellow-400">
              <AlertCircle size={13} className="shrink-0 mt-0.5" />
              <span>All open positions tied to this investment will be closed automatically.</span>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setWithdrawTarget(null)}
                disabled={withdrawing}
                className="flex-1 py-2.5 rounded-lg border border-border-primary text-xs text-text-secondary hover:text-text-primary hover:border-border-secondary transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submitWithdraw}
                disabled={withdrawing}
                className="flex-1 py-2.5 rounded-lg border border-red-500/40 text-red-400 text-xs font-bold hover:bg-red-500/10 disabled:opacity-50 transition-colors"
              >
                {withdrawing ? 'Withdrawing…' : 'Confirm Withdraw'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Refill Modal */}
      <Modal
        open={!!refillTarget}
        onClose={() => { if (!refilling) setRefillTarget(null); }}
        title="Refill Investment"
        width="sm"
      >
        {refillTarget && (
          <div className="space-y-4">
            <div className="rounded-lg bg-bg-secondary border border-border-primary p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-text-tertiary">Manager</span>
                <span className="text-text-primary font-medium">{refillTarget.manager_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-tertiary">Current Investment</span>
                <span className="text-text-primary font-semibold">${fmt(refillTarget.allocation_amount)}</span>
              </div>
            </div>

            <div className="rounded-lg border border-accent/30 bg-bg-secondary p-3 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">Wallet Balance</div>
                <div className="text-lg font-bold text-[#E94E1B] font-mono tabular-nums">
                  ${walletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
              <button type="button" onClick={() => setRefillAmount(String(walletBalance))} className="text-xs font-bold text-[#E94E1B] hover:underline">Max</button>
            </div>

            <div>
              <label className="block text-xs text-text-secondary mb-1.5">Add Amount ($)</label>
              <input
                type="number" min="1" step="0.01" value={refillAmount}
                onChange={(e) => setRefillAmount(e.target.value)}
                placeholder="Enter amount"
                className="w-full bg-bg-secondary border border-border-primary rounded-lg px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:border-accent/50"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => setRefillTarget(null)} disabled={refilling}
                className="flex-1 py-2.5 rounded-lg border border-border-primary text-xs text-text-secondary hover:text-text-primary hover:border-border-secondary transition-colors disabled:opacity-50">
                Cancel
              </button>
              <button type="button" onClick={submitRefill} disabled={refilling || !refillAmount}
                className="flex-1 py-2.5 rounded-lg bg-[#E94E1B] text-white text-xs font-bold hover:bg-[#C73E11] disabled:opacity-50 transition-colors">
                {refilling ? 'Adding…' : 'Add Funds'}
              </button>
            </div>
          </div>
        )}
      </Modal>

    </DashboardShell>
  );
}
