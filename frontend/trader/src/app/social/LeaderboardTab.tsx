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

function TraderCard({
  provider,
  onClick,
  onCopy,
  isSelf,
  onViewFollowers,
}: {
  provider: Provider;
  onClick: () => void;
  onCopy: (e: React.MouseEvent) => void;
  isSelf?: boolean;
  onViewFollowers?: (e: React.MouseEvent) => void;
}) {
  const initials = provider.provider_name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      onClick={onClick}
      className={clsx(
        'relative rounded-xl overflow-hidden border transition-all min-h-[200px] flex flex-col cursor-pointer group',
        'border-border-primary bg-bg-secondary hover:border-accent/45',
        '[data-theme="light"]:bg-bg-tertiary [data-theme="light"]:border-black'
      )}
    >
      <div className="absolute inset-0 opacity-20 pointer-events-none overflow-hidden">
        <svg className="absolute bottom-0 left-0 w-full h-20" viewBox="0 0 400 80" preserveAspectRatio="none">
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            d="M0 40 Q100 10 200 40 T400 40 L400 80 L0 80 Z"
            className="text-[var(--text-tertiary)]"
          />
        </svg>
      </div>

      <div className="relative z-10 p-4 flex flex-col flex-1">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-bg-tertiary border border-border-glass flex items-center justify-center text-sm font-bold text-text-primary shrink-0 [data-theme='light']:border-black">
              {initials}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold text-text-primary truncate">{provider.provider_name}</span>
                <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent text-[9px] font-bold uppercase shrink-0">Master</span>
                {isSelf && <span className="px-1.5 py-0.5 rounded bg-buy/15 text-buy text-[9px] font-bold uppercase shrink-0">You</span>}
              </div>
              <div className="text-xxs text-text-tertiary mt-0.5">Fee: {provider.performance_fee_pct}% · {provider.followers_count} followers</div>
            </div>
          </div>
          {isSelf ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onViewFollowers}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-buy/40 text-buy hover:bg-buy/15 transition-all"
              >
                {provider.followers_count} Followers
              </button>
              {provider.is_copying && (
                <a
                  href="/social?tab=my-copies"
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-danger/40 text-danger hover:bg-danger/15 transition-all"
                  title="You're mirroring your own master — click to stop"
                >
                  Stop Self-Follow
                </a>
              )}
            </div>
          ) : provider.is_copying ? (
            <span className="shrink-0 px-3 py-1.5 text-xs font-semibold rounded-lg border border-success/40 text-success bg-success/10">
              Following
            </span>
          ) : (
            <button
              type="button"
              onClick={onCopy}
              className={clsx(
                'shrink-0 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all',
                'border-accent text-accent hover:bg-accent hover:text-black',
                '[data-theme="light"]:border-black [data-theme="light"]:text-black [data-theme="light"]:hover:bg-black [data-theme="light"]:hover:text-[#F2EFE9]'
              )}
            >
              Follow
            </button>
          )}
        </div>

        <div className="mb-4">
          <div className="text-xxs text-text-tertiary mb-0.5">Total ROI</div>
          <div className={clsx('text-xl sm:text-2xl font-bold tabular-nums font-mono', provider.total_return_pct >= 0 ? 'text-buy' : 'text-sell')}>
            {provider.total_return_pct >= 0 ? '+' : ''}{provider.total_return_pct.toFixed(2)}%
          </div>
          {/* Raw, verifiable numbers behind the ROI — realized P&L, trades,
              win rate straight from trade history. */}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-text-tertiary tabular-nums">
            {typeof provider.total_profit_usd === 'number' && (
              <span>
                P&amp;L{' '}
                <span className={clsx('font-medium', provider.total_profit_usd >= 0 ? 'text-buy' : 'text-sell')}>
                  {provider.total_profit_usd >= 0 ? '+' : '-'}${Math.abs(provider.total_profit_usd).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                </span>
              </span>
            )}
            {typeof provider.win_rate === 'number' && (provider.total_trades || 0) > 0 && (
              <span>Win <span className="font-medium text-text-secondary">{provider.win_rate.toFixed(0)}%</span></span>
            )}
            <span>
              {(provider.total_trades || 0) > 0
                ? <>{provider.total_trades} trades</>
                : <span className="text-warning">No closed trades yet</span>}
            </span>
          </div>
        </div>

        {provider.strategy_info?.strategy_name && (
          <div className="mb-3 flex flex-wrap gap-1.5">
            {provider.strategy_info.market && (
              <span className="px-2 py-0.5 rounded-full bg-accent/10 border border-accent/20 text-[10px] font-medium text-accent">{provider.strategy_info.market}</span>
            )}
            {provider.strategy_info.risk_profile && (
              <span className={clsx('px-2 py-0.5 rounded-full text-[10px] font-medium',
                (provider.strategy_info.risk_profile || '').toLowerCase() === 'moderate' ? 'bg-warning/15 text-warning border border-warning/20' :
                ['low', 'conservative'].includes((provider.strategy_info.risk_profile || '').toLowerCase()) ? 'bg-success/15 text-success border border-success/20' :
                'bg-sell/15 text-sell border border-sell/20'
              )}>{provider.strategy_info.risk_profile}</span>
            )}
            {provider.strategy_info.expected_returns && (
              <span className="px-2 py-0.5 rounded-full bg-buy/10 border border-buy/20 text-[10px] font-medium text-buy">{provider.strategy_info.expected_returns}</span>
            )}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2 mt-auto pt-3 border-t border-border-glass [data-theme='light']:border-black">
          <div>
            <div className="text-xxs text-text-tertiary">Drawdown</div>
            <div className="text-xs font-semibold tabular-nums text-sell">{provider.max_drawdown_pct.toFixed(2)}%</div>
          </div>
          <div>
            <div className="text-xxs text-text-tertiary">Sharpe</div>
            <div className="text-xs font-semibold tabular-nums text-text-primary">{provider.sharpe_ratio.toFixed(2)}</div>
          </div>
          <div>
            <div className="text-xxs text-text-tertiary">Followers</div>
            <div className="text-xs font-semibold tabular-nums text-text-primary">{provider.followers_count.toLocaleString()}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Detail Modal ─── */
function DetailModal({
  detail,
  loading,
  onClose,
  onCopy,
}: {
  detail: ProviderDetail | null;
  loading: boolean;
  onClose: () => void;
  onCopy: () => void;
}) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-bg-base/75 backdrop-blur-sm" />
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-lg rounded-2xl bg-bg-secondary border border-border-glass p-6 overflow-y-auto max-h-[90vh]"
      >
        <button type="button" onClick={onClose} className="absolute top-3 right-3 text-text-tertiary hover:text-text-primary text-lg">✕</button>

        {loading ? (
          <Spinner />
        ) : detail ? (
          <>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-full bg-bg-tertiary border border-border-glass flex items-center justify-center text-sm font-bold text-text-primary">
                {detail.provider_name.slice(0, 2).toUpperCase()}
              </div>
              <div>
                <div className="text-sm font-semibold text-text-primary">{detail.provider_name}</div>
                <div className="text-xxs text-text-tertiary">Since {new Date(detail.created_at).toLocaleDateString()}</div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 mb-4">
              {[
                { label: 'Total ROI', value: `${detail.total_return_pct >= 0 ? '+' : ''}${detail.total_return_pct.toFixed(2)}%`, color: detail.total_return_pct >= 0 ? 'text-buy' : 'text-sell' },
                { label: 'Max DD', value: `${detail.max_drawdown_pct.toFixed(2)}%`, color: 'text-sell' },
                { label: 'Sharpe', value: detail.sharpe_ratio.toFixed(2), color: 'text-text-primary' },
                { label: 'Win Rate', value: `${detail.win_rate.toFixed(1)}%`, color: 'text-text-primary' },
                { label: 'Total Trades', value: detail.total_trades.toLocaleString(), color: 'text-text-primary' },
                { label: 'Total Profit', value: `$${detail.total_profit.toLocaleString()}`, color: detail.total_profit >= 0 ? 'text-buy' : 'text-sell' },
                { label: 'Followers', value: detail.followers_count.toLocaleString(), color: 'text-text-primary' },
                { label: 'Investors', value: detail.active_investors.toLocaleString(), color: 'text-text-primary' },
                { label: 'Fee', value: `${detail.performance_fee_pct}%`, color: 'text-text-primary' },
              ].map((s) => (
                <div key={s.label} className="rounded-lg bg-bg-primary/50 p-2">
                  <div className="text-xxs text-text-tertiary">{s.label}</div>
                  <div className={clsx('text-sm font-semibold tabular-nums', s.color)}>{s.value}</div>
                </div>
              ))}
            </div>

            {detail.description && (
              <p className="text-xs text-text-secondary mb-4">{detail.description}</p>
            )}

            {detail.strategy_info && Object.keys(detail.strategy_info).length > 0 && (
              <div className="mb-4"><StrategyInfoCard info={detail.strategy_info} /></div>
            )}

            <MonthlyChart data={detail.monthly_breakdown} />

            <button
              type="button"
              onClick={onCopy}
              disabled={detail.is_copying}
              className={clsx(
                'w-full mt-5 py-2.5 rounded-lg text-sm font-semibold transition-all',
                detail.is_copying
                  ? 'bg-bg-tertiary text-text-tertiary cursor-not-allowed'
                  : 'bg-accent text-black hover:bg-accent/90'
              )}
            >
              {detail.is_copying ? 'Already Following' : 'Follow Manager'}
            </button>
          </>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/* ─── Copy Modal ─── */
interface TradingAccount {
  id: string;
  account_number: string;
  balance: number;
  is_demo?: boolean;
}

function CopyModal({
  provider,
  onClose,
  onSuccess,
}: {
  provider: Provider | ProviderDetail;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [accounts, setAccounts] = useState<TradingAccount[]>([]);
  const [walletBalance, setWalletBalance] = useState(0);
  // Destination mode: a new dedicated CF account funded from main wallet,
  // or an existing live account the follower already trades from.
  const [destMode, setDestMode] = useState<'new' | 'existing'>('new');
  const [selectedAccountId, setSelectedAccountId] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [accRes, walRes] = await Promise.all([
          api.get<{ items: TradingAccount[] } | TradingAccount[]>('/accounts'),
          api.get<{ main_wallet_balance?: number }>('/wallet/summary'),
        ]);
        if (cancelled) return;
        const items: TradingAccount[] = Array.isArray(accRes)
          ? accRes
          : (accRes?.items ?? []);
        setAccounts(items.filter((a) => !a.is_demo));
        setWalletBalance(Number(walRes.main_wallet_balance) || 0);
      } catch {
        // non-critical
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId);

  const handleSubmit = async () => {
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) { toast.error('Enter a valid amount'); return; }
    if (destMode === 'new' && amt > walletBalance) {
      toast.error('Insufficient wallet balance');
      return;
    }
    if (destMode === 'existing') {
      if (!selectedAccountId) { toast.error('Pick a destination account'); return; }
      if (selectedAccount && amt > selectedAccount.balance) {
        toast.error(`Account balance $${selectedAccount.balance.toFixed(2)} is below allocation`);
        return;
      }
    }
    setSubmitting(true);
    try {
      const qs =
        destMode === 'existing' && selectedAccountId
          ? `?master_id=${provider.id}&account_id=${selectedAccountId}&amount=${amt}`
          : `?master_id=${provider.id}&amount=${amt}`;
      await api.post(`/social/copy${qs}`, {});
      toast.success(
        destMode === 'existing'
          ? `Now following ${provider.provider_name} — trades will mirror into ${selectedAccount?.account_number}`
          : `Now following ${provider.provider_name} — $${amt.toFixed(2)} deducted from wallet`,
      );
      onSuccess();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to start subscription');
    } finally {
      setSubmitting(false);
    }
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-bg-base/75 backdrop-blur-sm" />
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm rounded-2xl bg-bg-secondary border border-border-glass p-6"
      >
        <button type="button" onClick={onClose} className="absolute top-3 right-3 text-text-tertiary hover:text-text-primary text-lg">✕</button>
        <h3 className="text-sm font-semibold text-text-primary mb-1">Follow {provider.provider_name}</h3>
        <p className="text-xxs text-text-tertiary mb-4">Performance fee: {provider.performance_fee_pct}% · Min: ${provider.min_investment}</p>

        {/* Destination picker — new dedicated CF account vs an existing live account */}
        <div className="rounded-lg border border-accent/30 bg-bg-primary p-3 mb-3 space-y-3">
          <p className="text-xs font-semibold text-accent">Where should mirrored trades go?</p>
          <div className="grid grid-cols-1 gap-2">
            <label
              className={clsx(
                'cursor-pointer rounded-lg border p-2.5 text-xxs transition-colors',
                destMode === 'new'
                  ? 'border-accent/60 bg-accent/10'
                  : 'border-border-glass bg-bg-secondary hover:border-accent/30',
              )}
            >
              <input
                type="radio"
                name="dest-mode"
                checked={destMode === 'new'}
                onChange={() => {
                  setDestMode('new');
                  setSelectedAccountId('');
                }}
                className="sr-only"
              />
              <p className="font-semibold text-text-primary">Create new dedicated account</p>
              <p className="text-text-tertiary mt-0.5 leading-snug">
                A fresh CF account is opened and funded from your main wallet.
              </p>
            </label>
            <label
              className={clsx(
                'cursor-pointer rounded-lg border p-2.5 text-xxs transition-colors',
                destMode === 'existing'
                  ? 'border-accent/60 bg-accent/10'
                  : 'border-border-glass bg-bg-secondary hover:border-accent/30',
                accounts.length === 0 && 'opacity-60 cursor-not-allowed',
              )}
            >
              <input
                type="radio"
                name="dest-mode"
                checked={destMode === 'existing'}
                disabled={accounts.length === 0}
                onChange={() => setDestMode('existing')}
                className="sr-only"
              />
              <p className="font-semibold text-text-primary">Use an existing account</p>
              <p className="text-text-tertiary mt-0.5 leading-snug">
                {accounts.length === 0
                  ? 'No live accounts available.'
                  : 'Mirrored trades land in an account you already trade from.'}
              </p>
            </label>
          </div>
          {destMode === 'existing' && accounts.length > 0 && (
            <div>
              <label className="text-xxs text-text-secondary block mb-1">Destination account</label>
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="w-full rounded-lg border border-border-primary bg-bg-primary px-3 py-2 text-xs text-text-primary font-mono focus:border-accent/50 focus:outline-none"
              >
                <option value="">— Select —</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.account_number} · ${a.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-warning mt-1 leading-snug">
                Heads up: mirrored trades will mix with your own trades on this account, and lot sizing scales with the account&apos;s full equity.
              </p>
            </div>
          )}
        </div>

        {destMode === 'new' && (
          <div className="rounded-lg border border-accent/30 bg-bg-primary p-3 mb-4 flex items-center justify-between">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">From Main Wallet</div>
              <div className="text-lg font-bold text-accent font-mono tabular-nums">${walletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            </div>
            <button type="button" onClick={() => setAmount(String(Math.max(0, walletBalance)))} className="text-xs font-bold text-accent hover:underline">Max</button>
          </div>
        )}

        <label className="block text-xs text-text-secondary mb-1">
          {destMode === 'existing' ? 'Allocation Amount (USD)' : 'Investment Amount (USD)'}
        </label>
        <input
          type="number"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          min={provider.min_investment}
          max={destMode === 'existing' ? (selectedAccount?.balance ?? undefined) : walletBalance}
          placeholder={`Min $${provider.min_investment}`}
          className="mb-4 w-full rounded-lg border border-border-primary bg-bg-primary px-3 py-2 text-sm text-text-primary placeholder:text-text-tertiary focus:border-accent/50 focus:outline-none [data-theme='light']:border-black"
        />

        <button
          type="button"
          onClick={handleSubmit}
          disabled={
            submitting ||
            // In "new account" mode the backend creates a fresh CF account
            // from main wallet, so no existing account is needed. Only the
            // "existing" mode requires accounts.length > 0 + a selected id.
            (destMode === 'existing' && (accounts.length === 0 || !selectedAccountId))
          }
          className="w-full rounded-lg bg-accent py-2.5 text-sm font-semibold text-black transition-all hover:bg-accent/90 disabled:opacity-50"
        >
          {submitting ? 'Processing…' : 'Start Following'}
        </button>
      </div>
    </div>,
    document.body,
  );
}

/* ─── Leaderboard Tab ─── */
export function LeaderboardTab() {
  const { user } = useAuthStore();
  const currentUserId = user?.id || '';
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortBy>('total_return_pct');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProviderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [copyTarget, setCopyTarget] = useState<Provider | ProviderDetail | null>(null);

  /* Followers modal */
  const [showFollowers, setShowFollowers] = useState(false);
  const [followers, setFollowers] = useState<any[]>([]);
  const [followersLoading, setFollowersLoading] = useState(false);
  // Another provider's followers endpoint only returns the caller's OWN row
  // (is_you) plus aggregates — other investors' data is private.
  const [followersMeta, setFollowersMeta] = useState<{
    isSelf: boolean; total: number; avgProfitPct: number | null;
  }>({ isSelf: true, total: 0, avgProfitPct: null });

  const loadFollowers = async (e: React.MouseEvent, providerId: string, isSelf: boolean) => {
    e.stopPropagation();
    setFollowersLoading(true);
    try {
      const endpoint = isSelf ? '/followers/my-followers' : `/followers/provider/${providerId}`;
      const res = await api.get<any>(endpoint);
      const rows = Array.isArray(res?.followers) ? res.followers : [];
      setFollowers(rows);
      setFollowersMeta({
        isSelf,
        total: typeof res?.total_followers === 'number' ? res.total_followers : rows.length,
        avgProfitPct: typeof res?.avg_profit_pct === 'number' ? res.avg_profit_pct : null,
      });
      setShowFollowers(true);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to load followers'));
    } finally {
      setFollowersLoading(false);
    }
  };

  const fetchLeaderboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<PaginatedResponse<Provider>>('/social/leaderboard', {
        sort_by: sortBy,
        page: String(page),
        per_page: '20',
      });
      setProviders(res.items);
      setTotalPages(res.pages);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load leaderboard');
    } finally {
      setLoading(false);
    }
  }, [sortBy, page]);

  useEffect(() => { fetchLeaderboard(); }, [fetchLeaderboard]);

  const openDetail = async (id: string) => {
    setSelectedId(id);
    setDetailLoading(true);
    setDetail(null);
    try {
      const d = await api.get<ProviderDetail>(`/social/providers/${id}`);
      setDetail(d);
    } catch {
      toast.error('Failed to load provider details');
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <>
      {/* Sort bar */}
      <div className="flex items-center gap-2 mb-5 flex-wrap">
        <span className="text-xs text-text-tertiary mr-1">Sort by:</span>
        {SORT_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => { setSortBy(opt.value); setPage(1); }}
            className={clsx(
              'px-3 py-1.5 rounded-full text-xs font-medium border transition-all',
              sortBy === opt.value
                ? 'border-accent bg-accent/15 text-accent'
                : 'border-border-glass text-text-secondary hover:text-text-primary'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {error && <ErrorBanner message={error} onRetry={fetchLeaderboard} />}
      {loading ? <Spinner /> : providers.length === 0 ? (
        <EmptyState message="No providers found" />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {providers.map((p) => (
              <TraderCard
                key={p.id}
                provider={p}
                isSelf={p.user_id === currentUserId}
                onClick={() => openDetail(p.id)}
                onCopy={(e) => { e.stopPropagation(); setCopyTarget(p); }}
                onViewFollowers={(e) => loadFollowers(e, p.id, p.user_id === currentUserId)}
              />
            ))}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 mt-6">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1.5 rounded-lg text-xs border border-border-glass text-text-secondary disabled:opacity-30 hover:text-text-primary transition-all"
              >
                ← Prev
              </button>
              <span className="text-xs text-text-tertiary tabular-nums">{page} / {totalPages}</span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg text-xs border border-border-glass text-text-secondary disabled:opacity-30 hover:text-text-primary transition-all"
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}

      {/* Detail modal */}
      {selectedId && (
        <DetailModal
          detail={detail}
          loading={detailLoading}
          onClose={() => setSelectedId(null)}
          onCopy={() => { setSelectedId(null); setCopyTarget(detail); }}
        />
      )}

      {/* Copy modal */}
      {copyTarget && (
        <CopyModal
          provider={copyTarget}
          onClose={() => setCopyTarget(null)}
          onSuccess={() => { setCopyTarget(null); fetchLeaderboard(); }}
        />
      )}

      {/* Followers modal */}
      {showFollowers && createPortal(
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-bg-base/75 backdrop-blur-sm p-4" onClick={() => setShowFollowers(false)}>
          <div className="w-full max-w-3xl bg-bg-secondary border border-border-glass rounded-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-border-glass">
              <h3 className="text-base font-bold text-text-primary">Followers ({followersMeta.total})</h3>
              <button onClick={() => setShowFollowers(false)} className="text-text-tertiary hover:text-text-primary text-lg">✕</button>
            </div>
            <div className="p-5 max-h-[70vh] overflow-y-auto">
              {!followersMeta.isSelf && !followersLoading && (
                <div className="mb-4 flex flex-wrap gap-4 text-xs text-text-secondary">
                  <span>Total followers: <span className="font-mono text-text-primary">{followersMeta.total}</span></span>
                  {followersMeta.avgProfitPct !== null && (
                    <span>
                      Avg. follower profit:{' '}
                      <span className={clsx('font-mono font-bold', followersMeta.avgProfitPct >= 0 ? 'text-buy' : 'text-sell')}>
                        {followersMeta.avgProfitPct >= 0 ? '+' : ''}{followersMeta.avgProfitPct.toFixed(2)}%
                      </span>
                    </span>
                  )}
                  <span className="text-text-tertiary">Other investors&apos; details are private — only your own position is listed.</span>
                </div>
              )}
              {followersLoading ? <Spinner /> : followers.length === 0 ? (
                <div className="text-center py-12 text-sm text-text-tertiary">
                  {followersMeta.isSelf ? 'No followers yet' : 'You are not following this provider.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-border-glass">
                        {['Follower', 'Investment', 'Profit/Loss', 'Trades', 'Joined'].map(c => (
                          <th key={c} className="text-left px-3 py-2 text-xxs font-semibold text-text-tertiary uppercase">{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {followers.map((f: any) => (
                        <tr key={f.id} className="border-b border-border-glass/50 hover:bg-bg-hover/30">
                          <td className="px-3 py-3">
                            <p className="text-xs font-medium text-text-primary">
                              {f.user_name || (f.is_you ? 'You' : '—')}
                              {f.is_you && <span className="ml-2 rounded bg-accent/15 px-1.5 py-0.5 text-xxs text-accent">You</span>}
                            </p>
                            {f.account_number && <p className="text-xxs text-text-tertiary">{f.account_number}</p>}
                          </td>
                          <td className="px-3 py-3 text-xs font-mono text-text-primary">${(f.allocation_amount || 0).toLocaleString()}</td>
                          <td className="px-3 py-3">
                            <span className={clsx('text-xs font-mono font-bold', (f.total_profit || 0) >= 0 ? 'text-buy' : 'text-sell')}>
                              {(f.total_profit || 0) >= 0 ? '+' : ''}${(f.total_profit || 0).toLocaleString()}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-xs font-mono text-text-primary">{f.total_copied_trades || 0}</td>
                          <td className="px-3 py-3 text-xxs text-text-tertiary">{f.joined_at ? new Date(f.joined_at).toLocaleDateString() : '—'}</td>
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
    </>
  );
}

/* ─── My Copies Tab ─── */

