'use client';

/**
 * Copy-Trade Master detail — identity, lifetime stats, and three drill-down
 * tabs (trades, commissions, followers). Reached by clicking a row on
 * /business/masters. Date range on the top bar scopes the Trades and
 * Commissions tabs; Followers always shows the full roster.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { adminApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import toast from 'react-hot-toast';
import {
  ArrowLeft, Loader2, RefreshCw, Users, TrendingUp, DollarSign, Receipt,
  ChevronLeft, ChevronRight, Activity, Wallet, Percent, Calendar, Edit3, Save, X,
} from 'lucide-react';

const PAGE_SIZE = 25;

interface MasterOverview {
  master: {
    id: string;
    user_id: string | null;
    provider_name: string;
    email: string | null;
    master_type: string;
    status: string;
    performance_fee_pct: number;
    management_fee_pct: number;
    admin_commission_pct: number;
    min_investment: number;
    max_investors: number;
    description: string | null;
    created_at: string | null;
  };
  account: {
    id: string;
    account_number: string;
    balance: number;
    equity: number;
    credit: number;
    free_margin: number;
    margin_used: number;
    leverage: number;
    is_active: boolean;
  } | null;
  stats: {
    active_followers: number;
    total_followers_ever: number;
    total_aum: number;
    follower_gross_pnl_cum: number;
    open_trades: number;
    closed_trades: number;
    master_lifetime_pnl: number;
    total_performance_fees: number;
    total_management_fees: number;
    total_fees_earned: number;
    max_drawdown_pct: number;
    total_return_pct: number;
  };
}

interface TradeRow {
  id: string;
  symbol: string;
  side: string;
  lots: number;
  open_price: number;
  close_price: number;
  profit: number;
  swap: number;
  commission: number;
  close_reason: string | null;
  opened_at: string | null;
  closed_at: string | null;
}

interface TradesResponse {
  items: TradeRow[];
  total: number;
  pages: number;
  summary: { total_profit: number; total_lots: number };
}

interface CommissionRow {
  id: string;
  type: string;
  amount: number;
  balance_after: number | null;
  description: string | null;
  reference_id: string | null;
  follower: string | null;
  created_at: string | null;
}

interface CommissionsResponse {
  items: CommissionRow[];
  total: number;
  pages: number;
  summary: { total: number; performance_fee: number; management_fee: number };
}

interface FollowerRow {
  id: string;
  investor_user_id: string | null;
  investor_name: string;
  investor_email: string | null;
  copy_type: string;
  status: string;
  allocation_amount: number;
  units: number;
  total_profit: number;
  gross_pnl_cum: number;
  hwm_profit: number;
  last_distribution_at: string | null;
  created_at: string | null;
}

interface FollowersResponse { items: FollowerRow[]; total: number; pages: number }

function fmtMoney(n: number) {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fmtDate(s: string | null) {
  if (!s) return '—';
  return new Date(s).toLocaleDateString();
}
function fmtDateTime(s: string | null) {
  if (!s) return '—';
  return new Date(s).toLocaleString();
}

function masterTypeLabel(t: string) {
  if (t === 'signal_provider') return 'Copy Trader';
  if (t === 'pamm') return 'PAMM';
  if (t === 'mamm') return 'MAM';
  return t.replace('_', ' ');
}

type TabKey = 'trades' | 'commissions' | 'followers';

export default function MasterDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const masterId = params?.id;

  const [overview, setOverview] = useState<MasterOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [tab, setTab] = useState<TabKey>('trades');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // Edit-fees modal state
  const [editing, setEditing] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editPerf, setEditPerf] = useState('');
  const [editMgmt, setEditMgmt] = useState('');
  const [editAdmin, setEditAdmin] = useState('');
  const [editMin, setEditMin] = useState('');
  const [editMax, setEditMax] = useState('');

  const fetchOverview = useCallback(async () => {
    if (!masterId) return;
    setOverviewLoading(true);
    try {
      const res = await adminApi.get<MasterOverview>(`/business/masters/${masterId}`);
      setOverview(res);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load master');
    } finally {
      setOverviewLoading(false);
    }
  }, [masterId]);

  useEffect(() => { fetchOverview(); }, [fetchOverview]);

  const openEdit = () => {
    if (!overview) return;
    setEditPerf(String(overview.master.performance_fee_pct ?? ''));
    setEditMgmt(String(overview.master.management_fee_pct ?? ''));
    setEditAdmin(String(overview.master.admin_commission_pct ?? ''));
    setEditMin(String(overview.master.min_investment ?? ''));
    setEditMax(String(overview.master.max_investors ?? ''));
    setEditing(true);
  };

  const saveEdit = async () => {
    if (!masterId) return;
    setEditSaving(true);
    try {
      const body: Record<string, number> = {};
      const perf = parseFloat(editPerf); if (!Number.isNaN(perf)) body.performance_fee_pct = perf;
      const mgmt = parseFloat(editMgmt); if (!Number.isNaN(mgmt)) body.management_fee_pct = mgmt;
      const adm  = parseFloat(editAdmin); if (!Number.isNaN(adm)) body.admin_commission_pct = adm;
      const mn   = parseFloat(editMin);   if (!Number.isNaN(mn))  body.min_investment = mn;
      const mx   = parseInt(editMax, 10); if (!Number.isNaN(mx))  body.max_investors = mx;
      await adminApi.put(`/social/masters/${masterId}`, body);
      toast.success('Fees updated');
      setEditing(false);
      await fetchOverview();
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
    } finally {
      setEditSaving(false);
    }
  };

  const clearDates = () => { setDateFrom(''); setDateTo(''); };
  const quickRange = (days: number) => {
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - days);
    setDateFrom(from.toISOString().slice(0, 10));
    setDateTo(to.toISOString().slice(0, 10));
  };

  if (overviewLoading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[300px]">
        <Loader2 size={22} className="animate-spin text-text-tertiary" />
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="p-6 text-sm text-text-tertiary">
        Master not found.{' '}
        <button onClick={() => router.push('/business/masters')} className="text-accent underline">
          Back to list
        </button>
      </div>
    );
  }

  const { master, account, stats } = overview;
  const typeLabel = masterTypeLabel(master.master_type);

  return (
    <div className="p-6 space-y-4">
      {/* Breadcrumb */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => router.push('/business/masters')}
          className="inline-flex items-center gap-1.5 text-xs text-text-tertiary hover:text-text-primary"
        >
          <ArrowLeft size={13} /> Back to masters
        </button>
        <button
          onClick={fetchOverview}
          className="p-1.5 rounded-md border border-border-primary text-text-secondary hover:bg-bg-hover transition-fast"
        >
          <RefreshCw size={14} />
        </button>
      </div>

      {/* Identity header */}
      <div className="bg-bg-secondary border border-border-primary rounded-md p-4">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Users size={16} className="text-accent" />
              <h1 className="text-base font-semibold text-text-primary">{master.provider_name}</h1>
              <span className="text-xxs px-1.5 py-0.5 rounded-sm bg-primary/15 text-primary font-medium">
                {typeLabel}
              </span>
              <span
                className={cn(
                  'text-xxs px-1.5 py-0.5 rounded-sm font-medium capitalize',
                  master.status === 'approved' || master.status === 'active'
                    ? 'bg-success/15 text-success'
                    : master.status === 'pending'
                      ? 'bg-warning/15 text-warning'
                      : 'bg-danger/15 text-danger',
                )}
              >
                {master.status}
              </span>
            </div>
            <p className="text-xxs text-text-tertiary mt-1">
              {master.email || '—'} · Created {fmtDate(master.created_at)}
              {account && <> · Account <span className="font-mono text-text-secondary">{account.account_number}</span></>}
            </p>
            {master.description && (
              <p className="text-xxs text-text-secondary mt-2 max-w-2xl">{master.description}</p>
            )}
          </div>
          <div className="flex items-center gap-3 text-xxs text-text-tertiary">
            <span className="inline-flex items-center gap-1"><Percent size={11}/> Perf {master.performance_fee_pct}%</span>
            <span className="inline-flex items-center gap-1"><Percent size={11}/> Mgmt {master.management_fee_pct}%</span>
            <span className="inline-flex items-center gap-1"><Percent size={11}/> Platform {master.admin_commission_pct}%</span>
            <span className="inline-flex items-center gap-1"><DollarSign size={11}/> Min ${fmtMoney(master.min_investment)}</span>
            <button
              onClick={openEdit}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-xxs rounded border border-border-primary text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-fast"
            >
              <Edit3 size={11} /> Edit fees
            </button>
          </div>
        </div>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard icon={<Users size={13} />} label="Active followers" value={stats.active_followers.toString()} sub={`${stats.total_followers_ever} ever`} />
        <StatCard icon={<Wallet size={13} />} label="Active AUM" value={`$${fmtMoney(stats.total_aum)}`} sub={`${account ? `Bal $${fmtMoney(account.balance)}` : 'no account'}`} />
        <StatCard
          icon={<Receipt size={13} />}
          label="Lifetime fees"
          value={`$${fmtMoney(stats.total_performance_fees + stats.total_management_fees)}`}
          sub={`Perf $${fmtMoney(stats.total_performance_fees)} · Mgmt $${fmtMoney(stats.total_management_fees)}`}
          tone="success"
        />
        <StatCard
          icon={<TrendingUp size={13} />}
          label="Master P&L (lifetime)"
          value={`${stats.master_lifetime_pnl >= 0 ? '+' : ''}$${fmtMoney(stats.master_lifetime_pnl)}`}
          sub={`${stats.open_trades} open · ${stats.closed_trades} closed`}
          tone={stats.master_lifetime_pnl >= 0 ? 'success' : 'danger'}
        />
      </div>

      {/* Tabs + date filter */}
      <div className="bg-bg-secondary border border-border-primary rounded-md">
        <div className="px-3 pt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 border border-border-primary rounded-md p-0.5">
            {([
              ['trades', 'Trade History', Activity],
              ['commissions', 'Commissions', Receipt],
              ['followers', 'Followers', Users],
            ] as const).map(([k, label, Icon]) => (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium transition-fast',
                  tab === k ? 'bg-primary/20 text-primary' : 'text-text-tertiary hover:text-text-primary',
                )}
              >
                <Icon size={12} /> {label}
              </button>
            ))}
          </div>
          {tab !== 'followers' && (
            <div className="flex items-center gap-2 flex-wrap">
              <Calendar size={13} className="text-text-tertiary" />
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-7 px-2 text-xs rounded-md bg-bg-input border border-border-primary text-text-primary"
              />
              <span className="text-xxs text-text-tertiary">to</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-7 px-2 text-xs rounded-md bg-bg-input border border-border-primary text-text-primary"
              />
              <div className="flex items-center gap-1">
                {[7, 30, 90].map((d) => (
                  <button
                    key={d}
                    onClick={() => quickRange(d)}
                    className="h-7 px-2 text-xxs rounded-md border border-border-primary text-text-tertiary hover:text-text-primary hover:bg-bg-hover"
                  >
                    {d}d
                  </button>
                ))}
                {(dateFrom || dateTo) && (
                  <button
                    onClick={clearDates}
                    className="h-7 px-2 text-xxs rounded-md border border-border-primary text-text-tertiary hover:text-danger"
                  >
                    clear
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="p-3">
          {tab === 'trades' && masterId && <TradesTab masterId={masterId} from={dateFrom} to={dateTo} />}
          {tab === 'commissions' && masterId && <CommissionsTab masterId={masterId} from={dateFrom} to={dateTo} />}
          {tab === 'followers' && masterId && <FollowersTab masterId={masterId} />}
        </div>
      </div>

      {editing && (
        <div
          className="fixed inset-0 z-[1000] bg-bg-base/75 flex items-center justify-center p-4"
          onClick={() => !editSaving && setEditing(false)}
        >
          <div
            className="bg-bg-secondary border border-border-primary rounded-md shadow-modal w-full max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-border-primary flex items-start justify-between">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-accent/15 border border-accent/30 flex items-center justify-center shrink-0">
                  <Edit3 size={16} className="text-accent" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">Edit fees & limits</h3>
                  <p className="text-xxs text-text-tertiary mt-0.5">
                    {master.provider_name} · {typeLabel}
                  </p>
                </div>
              </div>
              <button onClick={() => !editSaving && setEditing(false)} className="text-text-tertiary hover:text-text-primary">
                <X size={16} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xxs font-medium text-text-tertiary mb-1">Performance fee %</label>
                  <input
                    type="number" min="0" max="50" step="0.5"
                    value={editPerf} onChange={(e) => setEditPerf(e.target.value)}
                    className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md text-text-primary"
                  />
                  <p className="text-xxs text-text-tertiary mt-1">Charged on follower profit above HWM.</p>
                </div>
                <div>
                  <label className="block text-xxs font-medium text-text-tertiary mb-1">Management fee % <span className="opacity-70">(annual)</span></label>
                  <input
                    type="number" min="0" max="10" step="0.1"
                    value={editMgmt} onChange={(e) => setEditMgmt(e.target.value)}
                    className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md text-text-primary"
                  />
                  <p className="text-xxs text-text-tertiary mt-1">Pro-rated daily on AUM.</p>
                </div>
                <div>
                  <label className="block text-xxs font-medium text-text-tertiary mb-1">Platform commission %</label>
                  <input
                    type="number" min="0" max="50" step="0.5"
                    value={editAdmin} onChange={(e) => setEditAdmin(e.target.value)}
                    className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md text-text-primary"
                  />
                  <p className="text-xxs text-text-tertiary mt-1">Platform's slice of the performance fee.</p>
                </div>
                <div>
                  <label className="block text-xxs font-medium text-text-tertiary mb-1">Min investment ($)</label>
                  <input
                    type="number" min="0" step="1"
                    value={editMin} onChange={(e) => setEditMin(e.target.value)}
                    className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md text-text-primary"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xxs font-medium text-text-tertiary mb-1">Max investors</label>
                  <input
                    type="number" min="1" step="1"
                    value={editMax} onChange={(e) => setEditMax(e.target.value)}
                    className="w-full text-xs py-1.5 px-2 bg-bg-input border border-border-primary rounded-md text-text-primary"
                  />
                </div>
              </div>
              <p className="text-xxs text-warning/90 bg-warning/5 border border-warning/20 rounded px-2 py-1.5">
                New rates apply to the next closed trade — existing fee ledger rows are not re-priced.
              </p>
            </div>

            <div className="px-5 py-3 border-t border-border-primary flex justify-end gap-2">
              <button
                onClick={() => setEditing(false)}
                disabled={editSaving}
                className="px-3 py-1.5 rounded-md text-xs text-text-secondary border border-border-primary hover:bg-bg-hover disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={saveEdit}
                disabled={editSaving}
                className="px-3 py-1.5 rounded-md text-xs font-medium bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {editSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                {editSaving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── sub-components ──────────────────────────────────────────────────────── */

function StatCard({
  icon, label, value, sub, tone = 'default',
}: { icon: React.ReactNode; label: string; value: string; sub?: string; tone?: 'default' | 'success' | 'danger' }) {
  return (
    <div className="bg-bg-secondary border border-border-primary rounded-md p-3">
      <div className="flex items-center gap-1.5 text-xxs text-text-tertiary uppercase tracking-wide">
        {icon} {label}
      </div>
      <div className={cn(
        'mt-1 text-base font-semibold font-mono tabular-nums',
        tone === 'success' && 'text-success',
        tone === 'danger' && 'text-danger',
        tone === 'default' && 'text-text-primary',
      )}>
        {value}
      </div>
      {sub && <div className="mt-0.5 text-xxs text-text-tertiary">{sub}</div>}
    </div>
  );
}

function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 pt-2">
      <button
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        className="p-1 rounded-md border border-border-primary disabled:opacity-30 hover:bg-bg-hover"
      ><ChevronLeft size={14} /></button>
      <span className="text-xxs text-text-tertiary tabular-nums">Page {page} / {pages}</span>
      <button
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
        className="p-1 rounded-md border border-border-primary disabled:opacity-30 hover:bg-bg-hover"
      ><ChevronRight size={14} /></button>
    </div>
  );
}

/* ── Trades tab ──────────────────────────────────────────────────────────── */

function TradesTab({ masterId, from, to }: { masterId: string; from: string; to: string }) {
  const [data, setData] = useState<TradesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);

  useEffect(() => { setPage(1); }, [from, to]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q: Record<string, string> = { page: String(page), per_page: String(PAGE_SIZE) };
      if (from) q.from = from;
      if (to) q.to = to;
      const res = await adminApi.get<TradesResponse>(`/business/masters/${masterId}/trades`, q);
      setData(res);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load trades');
    } finally {
      setLoading(false);
    }
  }, [masterId, from, to, page]);

  useEffect(() => { load(); }, [load]);

  const summary = data?.summary;

  return (
    <div className="space-y-2">
      {summary && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xxs text-text-tertiary">
          <span>Trades: <span className="text-text-primary font-mono">{data?.total ?? 0}</span></span>
          <span>Lots: <span className="text-text-primary font-mono">{summary.total_lots.toFixed(2)}</span></span>
          <span>
            Net P&L:{' '}
            <span className={cn('font-mono', summary.total_profit >= 0 ? 'text-success' : 'text-danger')}>
              {summary.total_profit >= 0 ? '+' : ''}${fmtMoney(summary.total_profit)}
            </span>
          </span>
        </div>
      )}
      <div className="overflow-x-auto border border-border-primary rounded-md">
        <table className="w-full min-w-[840px]">
          <thead>
            <tr className="bg-bg-tertiary/40 border-b border-border-primary text-xxs text-text-tertiary uppercase tracking-wide">
              <th className="text-left px-3 py-2 font-medium">Opened</th>
              <th className="text-left px-3 py-2 font-medium">Closed</th>
              <th className="text-left px-3 py-2 font-medium">Symbol</th>
              <th className="text-left px-3 py-2 font-medium">Side</th>
              <th className="text-right px-3 py-2 font-medium">Lots</th>
              <th className="text-right px-3 py-2 font-medium">Open</th>
              <th className="text-right px-3 py-2 font-medium">Close</th>
              <th className="text-right px-3 py-2 font-medium">Profit</th>
              <th className="text-right px-3 py-2 font-medium">Swap/Comm</th>
              <th className="text-left px-3 py-2 font-medium">Reason</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={10} className="text-center py-10"><Loader2 size={16} className="animate-spin inline-block text-text-tertiary" /></td></tr>
            ) : !data || data.items.length === 0 ? (
              <tr><td colSpan={10} className="text-center py-10 text-xs text-text-tertiary">No trades in this range</td></tr>
            ) : data.items.map((t) => (
              <tr key={t.id} className="border-b border-border-primary/40 hover:bg-bg-hover">
                <td className="px-3 py-1.5 text-xxs text-text-tertiary">{fmtDateTime(t.opened_at)}</td>
                <td className="px-3 py-1.5 text-xxs text-text-tertiary">{fmtDateTime(t.closed_at)}</td>
                <td className="px-3 py-1.5 text-xs text-text-primary font-medium">{t.symbol}</td>
                <td className="px-3 py-1.5 text-xxs capitalize">
                  <span className={cn('px-1.5 py-0.5 rounded-sm font-medium', t.side === 'buy' ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger')}>
                    {t.side}
                  </span>
                </td>
                <td className="px-3 py-1.5 text-xs text-right font-mono tabular-nums">{t.lots.toFixed(2)}</td>
                <td className="px-3 py-1.5 text-xs text-right font-mono tabular-nums text-text-secondary">{t.open_price}</td>
                <td className="px-3 py-1.5 text-xs text-right font-mono tabular-nums text-text-secondary">{t.close_price}</td>
                <td className={cn('px-3 py-1.5 text-xs text-right font-mono tabular-nums font-semibold', t.profit >= 0 ? 'text-success' : 'text-danger')}>
                  {t.profit >= 0 ? '+' : ''}${fmtMoney(t.profit)}
                </td>
                <td className="px-3 py-1.5 text-xxs text-right font-mono text-text-tertiary">
                  {t.swap ? `s ${t.swap.toFixed(2)}` : ''}{t.swap && t.commission ? ' · ' : ''}{t.commission ? `c ${t.commission.toFixed(2)}` : ''}
                </td>
                <td className="px-3 py-1.5 text-xxs text-text-tertiary">{t.close_reason || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={data?.pages ?? 1} onChange={setPage} />
    </div>
  );
}

/* ── Commissions tab ─────────────────────────────────────────────────────── */

function CommissionsTab({ masterId, from, to }: { masterId: string; from: string; to: string }) {
  const [data, setData] = useState<CommissionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [feeType, setFeeType] = useState<'' | 'performance_fee' | 'management_fee'>('');

  useEffect(() => { setPage(1); }, [from, to, feeType]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q: Record<string, string> = { page: String(page), per_page: String(PAGE_SIZE) };
      if (from) q.from = from;
      if (to) q.to = to;
      if (feeType) q.type = feeType;
      const res = await adminApi.get<CommissionsResponse>(`/business/masters/${masterId}/commissions`, q);
      setData(res);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load commissions');
    } finally {
      setLoading(false);
    }
  }, [masterId, from, to, feeType, page]);

  useEffect(() => { load(); }, [load]);

  const summary = data?.summary;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between flex-wrap gap-2">
        {summary && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xxs text-text-tertiary">
            <span>Rows: <span className="text-text-primary font-mono">{data?.total ?? 0}</span></span>
            <span>Total: <span className="text-success font-mono">+${fmtMoney(summary.total)}</span></span>
            <span>Performance: <span className="text-success font-mono">+${fmtMoney(summary.performance_fee)}</span></span>
            <span>Management: <span className="text-success font-mono">+${fmtMoney(summary.management_fee)}</span></span>
          </div>
        )}
        <select
          value={feeType}
          onChange={(e) => setFeeType(e.target.value as any)}
          className="h-7 px-2 text-xs rounded-md bg-bg-input border border-border-primary text-text-primary"
        >
          <option value="">All fee types</option>
          <option value="performance_fee">Performance fee</option>
          <option value="management_fee">Management fee</option>
        </select>
      </div>
      <div className="overflow-x-auto border border-border-primary rounded-md">
        <table className="w-full min-w-[720px]">
          <thead>
            <tr className="bg-bg-tertiary/40 border-b border-border-primary text-xxs text-text-tertiary uppercase tracking-wide">
              <th className="text-left px-3 py-2 font-medium">When</th>
              <th className="text-left px-3 py-2 font-medium">Type</th>
              <th className="text-right px-3 py-2 font-medium">Amount</th>
              <th className="text-left px-3 py-2 font-medium">From Follower</th>
              <th className="text-left px-3 py-2 font-medium">Description</th>
              <th className="text-right px-3 py-2 font-medium">Balance After</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="text-center py-10"><Loader2 size={16} className="animate-spin inline-block text-text-tertiary" /></td></tr>
            ) : !data || data.items.length === 0 ? (
              <tr><td colSpan={6} className="text-center py-10 text-xs text-text-tertiary">No commission rows in this range</td></tr>
            ) : data.items.map((r) => (
              <tr key={r.id} className="border-b border-border-primary/40 hover:bg-bg-hover">
                <td className="px-3 py-1.5 text-xxs text-text-tertiary whitespace-nowrap">{fmtDateTime(r.created_at)}</td>
                <td className="px-3 py-1.5 text-xxs">
                  <span className={cn(
                    'px-1.5 py-0.5 rounded-sm font-medium',
                    r.type === 'performance_fee' ? 'bg-accent/15 text-accent' : 'bg-primary/15 text-primary',
                  )}>
                    {r.type === 'performance_fee' ? 'Performance' : 'Management'}
                  </span>
                </td>
                <td className={cn('px-3 py-1.5 text-xs text-right font-mono tabular-nums font-semibold', r.amount >= 0 ? 'text-success' : 'text-danger')}>
                  {r.amount >= 0 ? '+' : ''}${fmtMoney(r.amount)}
                </td>
                <td className="px-3 py-1.5 text-xxs text-text-secondary">{r.follower || '—'}</td>
                <td className="px-3 py-1.5 text-xxs text-text-tertiary truncate max-w-xs">{r.description || '—'}</td>
                <td className="px-3 py-1.5 text-xxs text-right font-mono text-text-tertiary">
                  {r.balance_after !== null ? `$${fmtMoney(r.balance_after)}` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={data?.pages ?? 1} onChange={setPage} />
    </div>
  );
}

/* ── Followers tab ───────────────────────────────────────────────────────── */

function FollowersTab({ masterId }: { masterId: string }) {
  const [data, setData] = useState<FollowersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<'' | 'active' | 'closed' | 'paused'>('');

  useEffect(() => { setPage(1); }, [status]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q: Record<string, string> = { page: String(page), per_page: String(PAGE_SIZE) };
      if (status) q.status = status;
      const res = await adminApi.get<FollowersResponse>(`/business/masters/${masterId}/followers`, q);
      setData(res);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load followers');
    } finally {
      setLoading(false);
    }
  }, [masterId, status, page]);

  useEffect(() => { load(); }, [load]);

  const totals = useMemo(() => {
    const items = data?.items || [];
    const alloc = items.reduce((s, r) => s + r.allocation_amount, 0);
    const pnl = items.reduce((s, r) => s + r.total_profit, 0);
    return { alloc, pnl };
  }, [data]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xxs text-text-tertiary">
          <span>Showing: <span className="text-text-primary font-mono">{data?.items.length ?? 0} / {data?.total ?? 0}</span></span>
          <span>Allocated (page): <span className="text-text-primary font-mono">${fmtMoney(totals.alloc)}</span></span>
          <span>Profit (page): <span className={cn('font-mono', totals.pnl >= 0 ? 'text-success' : 'text-danger')}>
            {totals.pnl >= 0 ? '+' : ''}${fmtMoney(totals.pnl)}
          </span></span>
        </div>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as any)}
          className="h-7 px-2 text-xs rounded-md bg-bg-input border border-border-primary text-text-primary"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="closed">Closed</option>
        </select>
      </div>
      <div className="overflow-x-auto border border-border-primary rounded-md">
        <table className="w-full min-w-[820px]">
          <thead>
            <tr className="bg-bg-tertiary/40 border-b border-border-primary text-xxs text-text-tertiary uppercase tracking-wide">
              <th className="text-left px-3 py-2 font-medium">Follower</th>
              <th className="text-left px-3 py-2 font-medium">Type</th>
              <th className="text-left px-3 py-2 font-medium">Status</th>
              <th className="text-right px-3 py-2 font-medium">Allocated</th>
              <th className="text-right px-3 py-2 font-medium">Units</th>
              <th className="text-right px-3 py-2 font-medium">Profit</th>
              <th className="text-right px-3 py-2 font-medium">HWM</th>
              <th className="text-left px-3 py-2 font-medium">Joined</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="text-center py-10"><Loader2 size={16} className="animate-spin inline-block text-text-tertiary" /></td></tr>
            ) : !data || data.items.length === 0 ? (
              <tr><td colSpan={8} className="text-center py-10 text-xs text-text-tertiary">No followers</td></tr>
            ) : data.items.map((f) => (
              <tr key={f.id} className="border-b border-border-primary/40 hover:bg-bg-hover">
                <td className="px-3 py-1.5">
                  <div className="text-xs text-text-primary font-medium">{f.investor_name || f.investor_email || '—'}</div>
                  {f.investor_email && f.investor_name && (
                    <div className="text-xxs text-text-tertiary">{f.investor_email}</div>
                  )}
                </td>
                <td className="px-3 py-1.5 text-xxs capitalize text-text-secondary">{f.copy_type}</td>
                <td className="px-3 py-1.5 text-xxs">
                  <span className={cn(
                    'px-1.5 py-0.5 rounded-sm font-medium capitalize',
                    f.status === 'active' ? 'bg-success/15 text-success'
                      : f.status === 'paused' ? 'bg-warning/15 text-warning'
                      : 'bg-text-tertiary/15 text-text-tertiary',
                  )}>{f.status}</span>
                </td>
                <td className="px-3 py-1.5 text-xs text-right font-mono tabular-nums">${fmtMoney(f.allocation_amount)}</td>
                <td className="px-3 py-1.5 text-xxs text-right font-mono text-text-tertiary">{f.units.toFixed(4)}</td>
                <td className={cn('px-3 py-1.5 text-xs text-right font-mono tabular-nums', f.total_profit >= 0 ? 'text-success' : 'text-danger')}>
                  {f.total_profit >= 0 ? '+' : ''}${fmtMoney(f.total_profit)}
                </td>
                <td className="px-3 py-1.5 text-xxs text-right font-mono text-text-tertiary">${fmtMoney(f.hwm_profit)}</td>
                <td className="px-3 py-1.5 text-xxs text-text-tertiary">{fmtDate(f.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={data?.pages ?? 1} onChange={setPage} />
    </div>
  );
}
