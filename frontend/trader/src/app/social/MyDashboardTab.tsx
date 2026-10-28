'use client';

import { useState, useEffect, useCallback, useMemo, Fragment } from 'react';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import api from '@/lib/api/client';
import { getErrorMessage } from '@/lib/errors';
import { useAuthStore } from '@/stores/authStore';
import MasterEligibilityBanner from '@/components/social/MasterEligibilityBanner';
import {
  DollarSign, TrendingUp, ArrowDownToLine, Users, Clock,
  GraduationCap, ShieldCheck, BarChart2, Search, ArrowRight,
} from 'lucide-react';
import {
  TabId, SortBy, Provider, ProviderDetail, CopySubscription, CopyTradeRow,
  CopyTradesResponse, PaginatedResponse,
  CopyHistoryRow, CopyHistoryAccount, CopyHistoryResponse,
  MasterTxnFollower, MasterTxn, MasterTxnResponse, TXN_FILTERS,
  Spinner, EmptyState, ErrorBanner, MonthlyChart, StrategyInfoCard,
  TABS, VALID_TAB_IDS, tabFromQuery, SORT_OPTIONS,
} from './_shared';

export function MyDashboardTab() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [showFollowers, setShowFollowers] = useState(false);
  const [followers, setFollowers] = useState<any[]>([]);
  const [followersLoading, setFollowersLoading] = useState(false);

  useEffect(() => {
    (async () => {
      let res = null;
      try { res = await api.get<any>('/social/my-provider'); } catch {}
      setData(res);
      setLoading(false);
      if (res && res.status === 'approved') {
        loadFollowers();
      }
    })();
  }, []);

  const loadFollowers = async () => {
    setFollowersLoading(true);
    try {
      const res = await api.get<any>('/followers/my-followers');
      setFollowers(res.followers || []);
    } catch (e: unknown) {
      toast.error(getErrorMessage(e, 'Failed to load followers'));
    } finally {
      setFollowersLoading(false);
    }
  };

  if (loading) return <div className="flex justify-center py-16"><div className="w-6 h-6 border-2 border-buy border-t-transparent rounded-full animate-spin" /></div>;
  if (!data || data.status !== 'approved') return <div className="text-center py-16 text-xs text-text-tertiary">You are not an approved Trade Master. Apply in the &ldquo;Become Trade Master&rdquo; tab.</div>;

  const fmt = (n: number) => (n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-5">
      {/* Master badge + name */}
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-full bg-accent/15 border border-accent/30 flex items-center justify-center text-accent text-lg font-bold">M</div>
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-text-primary">Master Dashboard</h2>
            <span className="px-2 py-0.5 rounded-full bg-accent/15 border border-accent/30 text-accent text-[10px] font-bold uppercase tracking-wider">Master</span>
          </div>
          <p className="text-xs text-text-tertiary">Signal Provider · Since {data.created_at ? new Date(data.created_at).toLocaleDateString() : '—'}</p>
        </div>
      </div>

      {/* Key Stats Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div onClick={loadFollowers} className="rounded-xl border border-border-primary bg-bg-secondary p-3 cursor-pointer hover:ring-2 hover:ring-buy/30 transition-all">
          <p className="text-xxs text-text-tertiary">Followers</p>
          <p className="text-xl font-bold font-mono tabular-nums text-buy mt-0.5">{data.followers_count || 0}</p>
        </div>
        <div className="rounded-xl border border-border-primary bg-bg-secondary p-3">
          <p className="text-xxs text-text-tertiary">Active Investors</p>
          <p className="text-xl font-bold font-mono tabular-nums text-text-primary mt-0.5">{data.active_investors || 0} <span className="text-xs text-text-tertiary font-normal">/ {data.max_investors}</span></p>
        </div>
        <div className="rounded-xl border border-border-primary bg-bg-secondary p-3">
          <p className="text-xxs text-text-tertiary">Total AUM</p>
          <p className="text-xl font-bold font-mono tabular-nums text-success mt-0.5">${fmt(data.total_aum || 0)}</p>
        </div>
        <div className="rounded-xl border border-border-primary bg-bg-secondary p-3">
          <p className="text-xxs text-text-tertiary">Open Positions</p>
          <p className="text-xl font-bold font-mono tabular-nums text-text-primary mt-0.5">{data.open_positions || 0}</p>
        </div>
      </div>

      {/* Earnings / Profit Sharing Section */}
      <div className="rounded-xl border border-border-primary bg-bg-secondary overflow-hidden">
        <div className="px-4 py-3 border-b border-border-primary">
          <h3 className="text-sm font-semibold text-text-primary">Earnings & Profit Sharing</h3>
          <p className="text-xxs text-text-tertiary mt-0.5">Commission earned from your followers&apos; performance fees</p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 p-4">
          <div>
            <p className="text-xxs text-text-tertiary">Commission Earned</p>
            <p className="text-lg font-bold font-mono tabular-nums text-warning">${fmt(data.commission_earned || 0)}</p>
            <p className="text-[10px] text-text-tertiary mt-0.5">From followers</p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Commission Paid to Admin</p>
            <p className="text-lg font-bold font-mono tabular-nums text-sell">${fmt(data.admin_commission_paid || 0)}</p>
            <p className="text-[10px] text-text-tertiary mt-0.5">{data.admin_commission_pct || 0}% of your fee</p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Performance Fee Rate</p>
            <p className="text-lg font-bold font-mono text-text-primary">{data.performance_fee_pct}%</p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Followers&apos; Total Profit</p>
            <p className={clsx('text-lg font-bold font-mono tabular-nums', (data.total_investor_profit || 0) >= 0 ? 'text-buy' : 'text-sell')}>${fmt(data.total_investor_profit || 0)}</p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Management Fee</p>
            <p className="text-lg font-bold font-mono text-text-primary">{data.management_fee_pct || 0}%</p>
          </div>
        </div>
      </div>

      {/* Trading Activity */}
      <div className="rounded-xl border border-border-primary bg-bg-secondary overflow-hidden">
        <div className="px-4 py-3 border-b border-border-primary">
          <h3 className="text-sm font-semibold text-text-primary">Trading Activity</h3>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4">
          <div>
            <p className="text-xxs text-text-tertiary">Today&apos;s Trades</p>
            <p className="text-lg font-bold font-mono tabular-nums text-text-primary">{data.today_trades || 0}</p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Today&apos;s Profit</p>
            <p className={clsx('text-lg font-bold font-mono tabular-nums', (data.today_profit || 0) >= 0 ? 'text-buy' : 'text-sell')}>
              {(data.today_profit || 0) >= 0 ? '+' : ''}${fmt(data.today_profit || 0)}
            </p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Total Trades</p>
            <p className="text-lg font-bold font-mono tabular-nums text-text-primary">{data.total_trades || 0}</p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Win Rate</p>
            <p className={clsx('text-lg font-bold font-mono tabular-nums', (data.win_rate || 0) >= 50 ? 'text-buy' : 'text-sell')}>{data.win_rate?.toFixed(1) || '0.0'}%</p>
          </div>
        </div>
      </div>

      {/* Copy Trades Generated — mirrors spawned across all followers */}
      <div className="rounded-xl border border-border-primary bg-bg-secondary overflow-hidden">
        <div className="px-4 py-3 border-b border-border-primary">
          <h3 className="text-sm font-semibold text-text-primary">Copy Trades</h3>
          <p className="text-xxs text-text-tertiary mt-0.5">Mirrored trades generated across all your followers&apos; accounts</p>
        </div>
        <div className="grid grid-cols-3 gap-3 p-4">
          <div>
            <p className="text-xxs text-text-tertiary">Open</p>
            <p className="text-lg font-bold font-mono tabular-nums text-buy">{data.copy_open_count || 0}</p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Closed</p>
            <p className="text-lg font-bold font-mono tabular-nums text-text-primary">{data.copy_closed_count || 0}</p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Total</p>
            <p className="text-lg font-bold font-mono tabular-nums text-text-primary">{data.copy_total_count || 0}</p>
          </div>
        </div>
      </div>

      {/* Performance Stats */}
      <div className="rounded-xl border border-border-primary bg-bg-secondary overflow-hidden">
        <div className="px-4 py-3 border-b border-border-primary">
          <h3 className="text-sm font-semibold text-text-primary">Performance Stats</h3>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 text-xs">
          <div><p className="text-text-tertiary">Total Return</p><p className={clsx('font-mono font-bold text-base', data.total_return_pct >= 0 ? 'text-buy' : 'text-sell')}>{data.total_return_pct >= 0 ? '+' : ''}{data.total_return_pct?.toFixed(2)}%</p></div>
          <div><p className="text-text-tertiary">Max Drawdown</p><p className="text-sell font-mono font-bold text-base">{data.max_drawdown_pct?.toFixed(2)}%</p></div>
          <div><p className="text-text-tertiary">Sharpe Ratio</p><p className="text-text-primary font-mono font-bold text-base">{data.sharpe_ratio?.toFixed(2)}</p></div>
          <div><p className="text-text-tertiary">Total Profit</p><p className={clsx('font-mono font-bold text-base', data.total_profit >= 0 ? 'text-buy' : 'text-sell')}>${fmt(data.total_profit || 0)}</p></div>
          <div><p className="text-text-tertiary">Min Investment</p><p className="text-text-primary font-mono text-base">${fmt(data.min_investment || 0)}</p></div>
          <div><p className="text-text-tertiary">Status</p><p className="text-success capitalize text-base font-semibold">{data.status}</p></div>
        </div>
      </div>

      {/* My Followers Section */}
      <div className="rounded-xl border border-border-primary bg-bg-secondary overflow-hidden">
        <div className="px-4 py-3 border-b border-border-primary flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-text-primary">My Followers</h3>
            <p className="text-xxs text-text-tertiary mt-0.5">Users currently following your trades</p>
          </div>
          <button
            onClick={loadFollowers}
            disabled={followersLoading}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-accent/40 text-accent hover:bg-accent/10 transition-all disabled:opacity-50"
          >
            {followersLoading ? 'Loading...' : 'Refresh'}
          </button>
        </div>
        <div className="p-4">
          {followersLoading ? (
            <div className="flex justify-center py-8">
              <div className="w-6 h-6 border-2 border-buy border-t-transparent rounded-full animate-spin" />
            </div>
          ) : followers.length === 0 ? (
            <div className="text-center py-8 text-sm text-text-tertiary">No followers yet</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border-glass">
                    <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Follower</th>
                    <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">User ID</th>
                    <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Account</th>
                    <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Investment</th>
                    <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Profit/Loss</th>
                    <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">ROI %</th>
                    <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {followers.map((f) => (
                    <tr key={f.id} className="border-b border-border-glass/50 hover:bg-bg-hover/30 transition-colors">
                      <td className="px-3 py-3">
                        <div>
                          <p className="text-xs font-medium text-text-primary">{f.user_name}</p>
                          <p className="text-xxs text-text-tertiary">{f.user_email}</p>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-xxs text-accent font-mono font-semibold">{f.user_id}</p>
                      </td>
                      <td className="px-3 py-3 text-xs text-text-secondary font-mono">{f.account_number}</td>
                      <td className="px-3 py-3 text-right text-xs font-mono text-text-primary">${f.allocation_amount.toLocaleString()}</td>
                      <td className="px-3 py-3 text-right">
                        <span className={clsx('text-xs font-mono font-bold', f.total_profit >= 0 ? 'text-buy' : 'text-sell')}>
                          {f.total_profit >= 0 ? '+' : ''}${f.total_profit.toLocaleString()}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <span className={clsx('text-xs font-mono font-bold', f.profit_pct >= 0 ? 'text-buy' : 'text-sell')}>
                          {f.profit_pct >= 0 ? '+' : ''}{f.profit_pct}%
                        </span>
                      </td>
                      <td className="px-3 py-3 text-xxs text-text-tertiary">{new Date(f.joined_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Transaction History — commissions + withdrawals + transfers */}
      <MasterTransactionHistory />

      {/* Followers Modal */}
      {showFollowers && createPortal(
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-bg-base/75 backdrop-blur-sm p-4" onClick={() => setShowFollowers(false)}>
          <div className="w-full max-w-4xl bg-bg-secondary border border-border-glass rounded-2xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-border-glass bg-bg-tertiary/50">
              <h3 className="text-base font-bold text-text-primary">My Followers ({followers.length})</h3>
              <button onClick={() => setShowFollowers(false)} className="p-2 rounded-lg hover:bg-bg-hover transition-colors">
                <svg className="w-5 h-5 text-text-tertiary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-5 max-h-[70vh] overflow-y-auto">
              {followersLoading ? (
                <div className="flex justify-center py-12">
                  <div className="w-8 h-8 border-2 border-buy border-t-transparent rounded-full animate-spin" />
                </div>
              ) : followers.length === 0 ? (
                <div className="text-center py-12 text-sm text-text-tertiary">No followers yet</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-border-glass">
                        <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Follower</th>
                        <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">User ID</th>
                        <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Account</th>
                        <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Investment</th>
                        <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Profit/Loss</th>
                        <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">ROI %</th>
                        <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Copied Trades</th>
                        <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Joined</th>
                      </tr>
                    </thead>
                    <tbody>
                      {followers.map((f) => (
                        <tr key={f.id} className="border-b border-border-glass/50 hover:bg-bg-hover/30 transition-colors">
                          <td className="px-3 py-3">
                            <div>
                              <p className="text-xs font-medium text-text-primary">{f.user_name}</p>
                              <p className="text-xxs text-text-tertiary">{f.user_email}</p>
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <p className="text-xxs text-text-secondary font-mono">{f.user_id}</p>
                          </td>
                          <td className="px-3 py-3 text-xs text-text-secondary font-mono">{f.account_number}</td>
                          <td className="px-3 py-3 text-right text-xs font-mono text-text-primary">${f.allocation_amount.toLocaleString()}</td>
                          <td className="px-3 py-3 text-right">
                            <span className={clsx('text-xs font-mono font-bold', f.total_profit >= 0 ? 'text-buy' : 'text-sell')}>
                              {f.total_profit >= 0 ? '+' : ''}${f.total_profit.toLocaleString()}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right">
                            <span className={clsx('text-xs font-mono font-bold', f.profit_pct >= 0 ? 'text-buy' : 'text-sell')}>
                              {f.profit_pct >= 0 ? '+' : ''}{f.profit_pct}%
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right text-xs text-text-primary font-mono">{f.total_copied_trades}</td>
                          <td className="px-3 py-3 text-xxs text-text-tertiary">{new Date(f.joined_at).toLocaleDateString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function MasterTransactionHistory() {
  const [filter, setFilter] = useState<(typeof TXN_FILTERS)[number]['id']>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<MasterTxnResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const perPage = 15;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    (async () => {
      try {
        const res = await api.get<MasterTxnResponse>('/social/master/transactions', {
          page: String(page),
          per_page: String(perPage),
          filter_type: filter,
        });
        if (alive) setData(res);
      } catch (e) {
        if (alive) toast.error(getErrorMessage(e, 'Failed to load transaction history'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [filter, page]);

  const fmt = (n: number) =>
    n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const typeLabel = (t: string) => {
    switch (t) {
      case 'ib_commission':
        return { text: 'Commission', cls: 'bg-buy/15 text-buy border-buy/30' };
      case 'withdrawal':
        return { text: 'Withdrawal', cls: 'bg-sell/15 text-sell border-sell/30' };
      case 'transfer':
        return { text: 'Transfer', cls: 'bg-accent/15 text-accent border-accent/30' };
      case 'deposit':
        return { text: 'Deposit', cls: 'bg-success/15 text-success border-success/30' };
      case 'bonus':
        return { text: 'Bonus', cls: 'bg-warning/15 text-warning border-warning/30' };
      default:
        return { text: t, cls: 'bg-bg-tertiary text-text-secondary border-border-primary' };
    }
  };

  return (
    <div className="rounded-xl border border-border-primary bg-bg-secondary overflow-hidden">
      <div className="px-4 py-3 border-b border-border-primary flex items-center justify-between flex-wrap gap-2">
        <div>
          <h3 className="text-sm font-semibold text-text-primary">Master Account History</h3>
          <p className="text-xxs text-text-tertiary mt-0.5">
            Activity on your master pool account only — commissions earned per follower, plus any withdrawals or transfers of those earnings. General wallet activity lives in Funds → Transaction History.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {TXN_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setFilter(f.id);
                setPage(1);
              }}
              className={clsx(
                'px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-wide border transition-colors',
                filter === f.id
                  ? 'bg-accent/15 border-accent/40 text-accent'
                  : 'bg-bg-secondary border-border-primary text-text-secondary hover:bg-bg-hover',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 px-4 py-3 border-b border-border-primary bg-bg-tertiary/30">
          <div>
            <p className="text-xxs text-text-tertiary">Total Commission</p>
            <p className="text-sm font-bold font-mono tabular-nums text-buy">
              ${fmt(data.summary.total_commission)}
            </p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Total Withdrawn</p>
            <p className="text-sm font-bold font-mono tabular-nums text-sell">
              ${fmt(data.summary.total_withdrawn)}
            </p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Net Transferred</p>
            <p className="text-sm font-bold font-mono tabular-nums text-text-primary">
              {data.summary.total_transferred >= 0 ? '+' : ''}${fmt(data.summary.total_transferred)}
            </p>
          </div>
          <div>
            <p className="text-xxs text-text-tertiary">Total Deposits</p>
            <p className="text-sm font-bold font-mono tabular-nums text-success">
              ${fmt(data.summary.total_deposit)}
            </p>
          </div>
        </div>
      )}

      <div className="p-4">
        {loading ? (
          <div className="flex justify-center py-10">
            <div className="w-6 h-6 border-2 border-buy border-t-transparent rounded-full animate-spin" />
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="text-center py-10 text-sm text-text-tertiary">No transactions yet</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border-glass">
                  <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Date</th>
                  <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Type</th>
                  <th className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Source / Details</th>
                  <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Amount</th>
                  <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">Balance</th>
                  <th className="text-right px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase w-8"></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((t) => {
                  const lbl = typeLabel(t.type);
                  const isExpandable = t.type === 'ib_commission';
                  const isOpen = expanded === t.id;
                  return (
                    <Fragment key={t.id}>
                      <tr
                        className={clsx(
                          'border-b border-border-glass/50 transition-colors',
                          isExpandable ? 'cursor-pointer hover:bg-bg-hover/30' : 'hover:bg-bg-hover/15',
                        )}
                        onClick={() => isExpandable && setExpanded(isOpen ? null : t.id)}
                      >
                        <td className="px-3 py-3 text-xxs text-text-secondary whitespace-nowrap">
                          {t.created_at ? new Date(t.created_at).toLocaleString() : '—'}
                        </td>
                        <td className="px-3 py-3">
                          <span className={clsx('px-2 py-0.5 rounded text-[9px] font-bold uppercase border', lbl.cls)}>
                            {lbl.text}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-xs text-text-primary">
                          {t.type === 'ib_commission' ? (
                            t.follower ? (
                              <div>
                                <p className="font-medium">{t.follower.name}</p>
                                <p className="text-xxs text-text-tertiary">
                                  {t.symbol ? `${t.symbol} ${t.side?.toUpperCase() ?? ''} ${t.lots ?? ''} lots` : t.follower.email}
                                </p>
                              </div>
                            ) : (
                              <span className="text-text-tertiary">Copy trade</span>
                            )
                          ) : (
                            <span className="text-text-secondary">{t.description || '—'}</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <span
                            className={clsx(
                              'text-xs font-mono font-bold tabular-nums',
                              t.amount >= 0 ? 'text-buy' : 'text-sell',
                            )}
                          >
                            {t.amount >= 0 ? '+' : ''}${fmt(Math.abs(t.amount))}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right text-xxs text-text-tertiary font-mono tabular-nums">
                          {t.balance_after != null ? `$${fmt(t.balance_after)}` : '—'}
                        </td>
                        <td className="px-3 py-3 text-right">
                          {isExpandable && (
                            <span
                              className={clsx(
                                'inline-block text-text-tertiary transition-transform',
                                isOpen && 'rotate-180',
                              )}
                            >
                              ▾
                            </span>
                          )}
                        </td>
                      </tr>
                      {isExpandable && isOpen && (
                        <tr className="bg-bg-tertiary/40">
                          <td colSpan={6} className="px-3 py-3">
                            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xxs">
                              <div>
                                <p className="text-text-tertiary uppercase tracking-wider mb-0.5">Follower P/L (Gross)</p>
                                <p className={clsx('font-mono font-bold text-sm', (t.gross_profit ?? 0) >= 0 ? 'text-buy' : 'text-sell')}>
                                  {(t.gross_profit ?? 0) >= 0 ? '+' : ''}${fmt(t.gross_profit ?? 0)}
                                </p>
                              </div>
                              <div>
                                <p className="text-text-tertiary uppercase tracking-wider mb-0.5">Perf Fee {t.performance_fee_pct?.toFixed(0)}%</p>
                                <p className="font-mono font-bold text-sm text-text-primary">
                                  ${fmt(t.performance_fee_gross ?? 0)}
                                </p>
                              </div>
                              <div>
                                <p className="text-text-tertiary uppercase tracking-wider mb-0.5">Platform Cut {t.admin_commission_pct?.toFixed(0)}%</p>
                                <p className="font-mono font-bold text-sm text-sell">
                                  −${fmt(t.admin_fee ?? 0)}
                                </p>
                              </div>
                              <div>
                                <p className="text-text-tertiary uppercase tracking-wider mb-0.5">You Earned</p>
                                <p className="font-mono font-bold text-sm text-buy">
                                  +${fmt(t.master_net ?? 0)}
                                </p>
                              </div>
                              <div>
                                <p className="text-text-tertiary uppercase tracking-wider mb-0.5">Follower ID</p>
                                <p className="font-mono text-text-secondary truncate text-xs">{t.follower?.user_id ?? '—'}</p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {data && data.pages > 1 && (
          <div className="flex items-center justify-between mt-4 px-1">
            <p className="text-xxs text-text-tertiary">
              Page {data.page} of {data.pages} · {data.total} entries
            </p>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={data.page <= 1 || loading}
                className="px-3 py-1 rounded-md text-xxs font-semibold border border-border-primary text-text-secondary hover:bg-bg-hover disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Prev
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(data.pages, p + 1))}
                disabled={data.page >= data.pages || loading}
                className="px-3 py-1 rounded-md text-xxs font-semibold border border-border-primary text-text-secondary hover:bg-bg-hover disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

