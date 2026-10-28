'use client';

import { useState, useEffect, useCallback, useMemo, Suspense, Fragment } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'next/navigation';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import DashboardShell from '@/components/layout/DashboardShell';
import DemoLockGate from '@/components/demo/DemoLockGate';
import { useAuthStore } from '@/stores/authStore';
import api from '@/lib/api/client';
import { getErrorMessage } from '@/lib/errors';
import MasterEligibilityBanner from '@/components/social/MasterEligibilityBanner';
import {
  DollarSign,
  TrendingUp,
  ArrowDownToLine,
  Users,
  Clock,
  GraduationCap,
  ShieldCheck,
  BarChart2,
  Search,
  ArrowRight,
} from 'lucide-react';

import {
  TabId, Provider, ProviderDetail, CopySubscription,
  Spinner, EmptyState, ErrorBanner, TABS, VALID_TAB_IDS, tabFromQuery,
} from './_shared';
import { LeaderboardTab } from './LeaderboardTab';
import { MyCopiesTab } from './MyCopiesTab';
import { BecomeProviderTab } from './BecomeProviderTab';
import { MyDashboardTab } from './MyDashboardTab';
import { CopyTradeHistoryTab } from './CopyTradeHistoryTab';

function SocialPageInner() {
  const isDemo = useAuthStore((s) => s.user?.is_demo);
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<TabId>(() => tabFromQuery(searchParams.get('tab')));

  // Aggregate stats for the top 4 cards (DAG mockup). Refetched on mount.
  // Backend returns my-copies list — we sum invested/profit/this-month locally.
  const [copySummary, setCopySummary] = useState({
    totalInvested: 0,
    totalProfit: 0,
    profitThisMonth: 0,
    activeCopies: 0,
  });
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get<{ items: Array<{
          allocated_amount?: number; current_value?: number; total_pnl?: number;
          joined_at?: string; status?: string;
        }> }>('/social/my-allocations');
        const items = res.items ?? [];
        const active = items.filter((i) => (i.status || 'active') === 'active');
        const totalInvested = active.reduce((s, i) => s + (Number(i.allocated_amount) || 0), 0);
        const totalProfit = active.reduce((s, i) => s + (Number(i.total_pnl) || 0), 0);
        const now = new Date();
        const thisMonthCutoff = new Date(now.getFullYear(), now.getMonth(), 1);
        const profitThisMonth = active
          .filter((i) => i.joined_at && new Date(i.joined_at) >= thisMonthCutoff)
          .reduce((s, i) => s + (Number(i.total_pnl) || 0), 0);
        if (!cancelled) {
          setCopySummary({
            totalInvested,
            totalProfit,
            profitThisMonth,
            activeCopies: active.length,
          });
        }
      } catch {
        // empty state — stay at zero
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setActiveTab(tabFromQuery(searchParams.get('tab')));
  }, [searchParams]);

  const tabIndex = TABS.findIndex((t) => t.id === activeTab);
  const slideIndex = tabIndex >= 0 ? tabIndex : 0;

  if (isDemo) {
    return (
      <DashboardShell>
        <DemoLockGate
          feature="Trade Master"
          description="Trade Master and becoming a provider require a real trading account. Register a live account to follow top traders or share your strategy."
        >
          <></>
        </DemoLockGate>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell mainClassName="p-0 flex flex-col min-h-0 overflow-hidden">
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-10 py-4 sm:py-6">
          {/* Hero — compact on mobile */}
          <section className="relative overflow-hidden rounded-xl border border-border-primary bg-card mb-3 sm:mb-5">
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-br from-accent/[0.12] via-transparent to-accent/[0.05]"
              aria-hidden
            />
            <div className="relative z-10 px-3 sm:px-6 py-3 sm:py-8">
              <h1 className="text-base sm:text-3xl font-bold text-text-primary mb-1 sm:mb-2 leading-tight">
                Copy Trading
              </h1>
              <p className="text-xs sm:text-sm text-text-secondary max-w-2xl hidden sm:block">
                Follow top traders and earn by copying their trades. For pooled accounts, use{' '}
                <span className="text-accent font-medium">PAMM</span> in the sidebar.
              </p>
            </div>
          </section>

          {/* ── 4 Stat Cards — clean Vantage style ── */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-3 sm:mb-5">
            {/* Total Invested */}
            <div className="rounded-2xl p-4 bg-bg-card border border-border-primary">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FCE6DD] flex items-center justify-center shrink-0">
                  <DollarSign size={18} className="text-[#E94E1B]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] uppercase tracking-wide text-text-tertiary font-semibold">Total Invested</p>
                  <p className="text-lg font-bold text-text-primary mt-1 font-mono tabular-nums truncate">
                    ${copySummary.totalInvested.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                </div>
              </div>
            </div>

            {/* Total Profit */}
            <div className="rounded-2xl p-4 bg-bg-card border border-border-primary">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FCE6DD] flex items-center justify-center shrink-0">
                  <TrendingUp size={18} className="text-[#E94E1B]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] uppercase tracking-wide text-text-tertiary font-semibold">Total Profit</p>
                  <p className="text-lg font-bold text-text-primary mt-1 font-mono tabular-nums truncate">
                    ${copySummary.totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                </div>
              </div>
            </div>

            {/* Profit This Month */}
            <div className="rounded-2xl p-4 bg-bg-card border border-border-primary">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FCE6DD] flex items-center justify-center shrink-0">
                  <ArrowDownToLine size={18} className="text-[#E94E1B]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] uppercase tracking-wide text-text-tertiary font-semibold">Profit This Month</p>
                  <p className="text-lg font-bold text-text-primary mt-1 font-mono tabular-nums truncate">
                    ${copySummary.profitThisMonth.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                </div>
              </div>
            </div>

            {/* Active Copy Trades */}
            <div className="rounded-2xl p-4 bg-bg-card border border-border-primary">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FCE6DD] flex items-center justify-center shrink-0">
                  <Users size={18} className="text-[#E94E1B]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] uppercase tracking-wide text-text-tertiary font-semibold">Active Copy Trades</p>
                  <p className="text-lg font-bold text-text-primary mt-1 font-mono tabular-nums">
                    {copySummary.activeCopies} <span className="text-xs font-medium text-text-tertiary">/ 10</span>
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-border-primary bg-card">
            <div className="relative border-b border-border-primary bg-card overflow-x-auto scrollbar-none">
              <div className="flex min-h-[44px] sm:min-h-[52px] min-w-max sm:min-w-0">
                {TABS.map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={clsx(
                        'relative z-10 flex-1 whitespace-nowrap border-0 bg-transparent py-3 sm:py-3.5 px-3 sm:px-4 text-[11px] sm:text-sm font-semibold outline-none',
                        'transition-colors duration-300',
                        active
                          ? 'text-accent border-b-2 border-accent'
                          : 'text-text-secondary hover:text-text-primary',
                      )}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              key={activeTab}
              className="bg-card-nested p-4 md:p-6 animate-wallet-fund-enter-lg min-h-[200px]"
            >
              {activeTab === 'leaderboard' && <LeaderboardTab />}
              {activeTab === 'my-copies' && <MyCopiesTab />}
              {activeTab === 'become-provider' && <BecomeProviderTab />}
              {activeTab === 'my-dashboard' && <MyDashboardTab />}
              {activeTab === 'trade-history' && <CopyTradeHistoryTab />}
            </div>
          </div>

          {/* ── Why Copy Top Traders? ── */}
          <div className="mt-4 sm:mt-6 rounded-2xl bg-bg-card border border-border-primary p-4 sm:p-5">
            <h3 className="text-base font-bold text-text-primary mb-4">Why Copy Top Traders?</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {[
                { icon: Clock, tile: 'bg-[#FCE6DD]', fg: 'text-[#E94E1B]', title: 'Save Time', desc: 'No need to analyze the market' },
                { icon: GraduationCap, tile: 'bg-[#FCE6DD]', fg: 'text-[#E94E1B]', title: 'Learn & Grow', desc: 'Learn strategies from top traders' },
                { icon: ShieldCheck, tile: 'bg-[#FCE6DD]', fg: 'text-[#E94E1B]', title: 'Risk Management', desc: 'Diversified portfolio with top traders' },
                { icon: BarChart2, tile: 'bg-[#FCE6DD]', fg: 'text-[#E94E1B]', title: 'Transparent Performance', desc: 'Real-time results and performance tracking' },
              ].map((b) => (
                <div key={b.title} className="flex items-start gap-3">
                  <div className={clsx('w-10 h-10 rounded-xl flex items-center justify-center shrink-0', b.tile)}>
                    <b.icon size={18} className={b.fg} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-text-primary">{b.title}</p>
                    <p className="text-[11px] text-text-tertiary mt-0.5 leading-relaxed">{b.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* ── How Copy Trading Works? (3-step horizontal flow) ── */}
          <div className="mt-3 sm:mt-4 rounded-2xl bg-bg-card border border-border-primary p-4 sm:p-5">
            <h3 className="text-base font-bold text-text-primary mb-4">How Copy Trading Works?</h3>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 sm:gap-2">
              {[
                { icon: Search, tile: 'bg-[#FCE6DD]', fg: 'text-[#E94E1B]', title: 'Choose a Master', desc: 'Select a top trader' },
                { icon: DollarSign, tile: 'bg-[#FCE6DD]', fg: 'text-[#E94E1B]', title: 'Set Your Amount', desc: 'Invest any amount' },
                { icon: ArrowDownToLine, tile: 'bg-[#FCE6DD]', fg: 'text-[#E94E1B]', title: 'Start Copying', desc: 'We copy trades for you' },
              ].map((s, idx, arr) => (
                <div key={s.title} className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className={clsx('w-12 h-12 rounded-xl flex items-center justify-center shrink-0', s.tile)}>
                      <s.icon size={20} className={s.fg} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-text-primary">{idx + 1}. {s.title}</p>
                      <p className="text-[11px] text-text-tertiary mt-0.5">{s.desc}</p>
                    </div>
                  </div>
                  {idx < arr.length - 1 && (
                    <ArrowRight size={18} className="text-text-tertiary hidden sm:block shrink-0" />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}

export default function SocialPage() {
  return (
    <Suspense fallback={null}>
      <SocialPageInner />
    </Suspense>
  );
}



