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

export function MyCopiesTab() {
  const [copies, setCopies] = useState<CopySubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [tradesTarget, setTradesTarget] = useState<CopySubscription | null>(null);
  const [tradesData, setTradesData] = useState<CopyTradesResponse | null>(null);
  const [tradesLoading, setTradesLoading] = useState(false);
  const [refillTarget, setRefillTarget] = useState<CopySubscription | null>(null);
  const [refillAmount, setRefillAmount] = useState('');
  const [refilling, setRefilling] = useState(false);
  const [walletBal, setWalletBal] = useState(0);
  const [earnings, setEarnings] = useState<{ total_profit: number; commission_to_master: number; total_invested: number } | null>(null);

  const fetchCopies = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ items: CopySubscription[]; total: number }>('/social/my-copies');
      setCopies(res.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load copies');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchWalletBal = useCallback(async () => {
    try {
      const s = await api.get<{ main_wallet_balance?: number }>('/wallet/summary');
      setWalletBal(Number(s.main_wallet_balance) || 0);
    } catch { setWalletBal(0); }
  }, []);

  const fetchEarnings = useCallback(async () => {
    try {
      const e = await api.get<{ total_profit: number; commission_to_master: number; total_invested: number }>('/social/follower-earnings');
      setEarnings(e);
    } catch { setEarnings(null); }
  }, []);

  useEffect(() => { fetchCopies(); fetchWalletBal(); fetchEarnings(); }, [fetchCopies, fetchWalletBal, fetchEarnings]);

  const stopCopy = async (id: string, name: string) => {
    setStoppingId(id);
    try {
      const res = await api.delete<{ returned_to_wallet?: number }>(`/social/copy/${id}`);
      const returned = res?.returned_to_wallet;
      toast.success(returned != null ? `Stopped following ${name} — $${returned.toFixed(2)} returned to wallet` : `Stopped following ${name}`);
      setCopies((prev) => prev.filter((c) => c.id !== id));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to stop subscription');
    } finally {
      setStoppingId(null);
    }
  };

  const withdrawManaged = async (id: string, name: string) => {
    if (!confirm(`Withdraw from ${name}? All open positions will be closed at market price.`)) return;
    setStoppingId(id);
    try {
      await api.delete(`/social/mamm-pamm/${id}/withdraw`);
      toast.success(`Withdrawn from ${name}`);
      setCopies((prev) => prev.filter((c) => c.id !== id));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to withdraw');
    } finally {
      setStoppingId(null);
    }
  };

  const openRefill = (c: CopySubscription) => {
    setRefillTarget(c);
    setRefillAmount('');
    fetchWalletBal();
  };

  const openTrades = async (c: CopySubscription) => {
    setTradesTarget(c);
    setTradesData(null);
    setTradesLoading(true);
    try {
      const res = await api.get<CopyTradesResponse>(`/social/copies/${c.id}/trades`);
      setTradesData(res);
    } catch (e: unknown) {
      toast.error(getErrorMessage(e, 'Failed to load copy trades'));
      setTradesTarget(null);
    } finally {
      setTradesLoading(false);
    }
  };

  // Live-refresh the open copy trades while the modal is open — the backend
  // recomputes each position's P&L from the current tick, so a 2 s poll keeps
  // the follower's P&L moving with the price (same cadence as positions).
  useEffect(() => {
    if (!tradesTarget) return;
    let cancelled = false;
    const tick = async () => {
      if (cancelled || (typeof document !== 'undefined' && document.hidden)) return;
      try {
        const res = await api.get<CopyTradesResponse>(`/social/copies/${tradesTarget.id}/trades`);
        if (!cancelled) setTradesData(res);
      } catch {
        /* ignore transient blips — next tick retries */
      }
    };
    const id = setInterval(tick, 2000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [tradesTarget]);

  const submitRefill = async () => {
    if (!refillTarget) return;
    const amt = parseFloat(refillAmount);
    if (!amt || amt <= 0) { toast.error('Enter a valid amount'); return; }
    if (amt > walletBal) { toast.error('Insufficient wallet balance'); return; }
    setRefilling(true);
    try {
      // Use the invest endpoint — it now supports top-up for existing allocations
      const isCopy = refillTarget.copy_type === 'signal';
      if (isCopy) {
        // For signal copies, use the copy endpoint with same master
        await api.post(`/social/copy?master_id=${refillTarget.master_id}&account_id=${refillTarget.id}&amount=${amt}`, {});
      } else {
        // For PAMM/MAM, use the invest endpoint (supports top-up)
        const accts = await api.get<{ items: Array<{ id: string }> }>('/accounts');
        const firstLive = (accts.items ?? [])[0];
        if (!firstLive) { toast.error('No trading account found'); setRefilling(false); return; }
        await api.post(`/social/mamm-pamm/${refillTarget.master_id}/invest?account_id=${firstLive.id}&amount=${amt}`, {});
      }
      toast.success(`Added $${amt.toFixed(2)} to ${refillTarget.provider_name}`);
      setRefillTarget(null);
      fetchCopies();
      fetchWalletBal();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Refill failed');
    } finally {
      setRefilling(false);
    }
  };

  if (loading) return <Spinner />;
  if (error) return <ErrorBanner message={error} onRetry={fetchCopies} />;
  if (copies.length === 0) return <EmptyState message="No active Trade Master subscriptions yet" />;

  return (
    <div className="space-y-3">
      {/* Follower earnings summary — profit kept vs commission paid to masters */}
      {earnings && (
        <div className="rounded-xl border border-border-primary bg-bg-secondary overflow-hidden">
          <div className="px-4 py-3 border-b border-border-primary">
            <h3 className="text-sm font-semibold text-text-primary">Your Copy-Trading Earnings</h3>
            <p className="text-xxs text-text-tertiary mt-0.5">What you kept from copying, and the performance-fee commission paid to your masters</p>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 p-4">
            <div>
              <p className="text-xxs text-text-tertiary">Profit from Copy Trading</p>
              <p className={clsx('text-lg font-bold font-mono tabular-nums', earnings.total_profit >= 0 ? 'text-buy' : 'text-sell')}>
                {earnings.total_profit >= 0 ? '+' : ''}${earnings.total_profit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-[10px] text-text-tertiary mt-0.5">Net, after fees</p>
            </div>
            <div>
              <p className="text-xxs text-text-tertiary">Commission Paid to Master</p>
              <p className="text-lg font-bold font-mono tabular-nums text-warning">
                ${earnings.commission_to_master.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-[10px] text-text-tertiary mt-0.5">Performance fees</p>
            </div>
            <div>
              <p className="text-xxs text-text-tertiary">Total Invested</p>
              <p className="text-lg font-bold font-mono tabular-nums text-text-primary">
                ${earnings.total_invested.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-[10px] text-text-tertiary mt-0.5">Active allocations</p>
            </div>
          </div>
        </div>
      )}
      {copies.map((c) => (
        <div
          key={c.id}
          className="flex items-center justify-between gap-4 p-4 rounded-xl bg-bg-secondary border border-border-glass [data-theme='light']:bg-bg-tertiary [data-theme='light']:border-black"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-sm font-semibold text-text-primary truncate">{c.provider_name}</span>
              <span className={clsx(
                'px-1.5 py-0.5 rounded text-[10px] font-medium',
                c.status === 'active' ? 'bg-buy/20 text-buy' : 'bg-text-tertiary/20 text-text-tertiary'
              )}>
                {c.status}
              </span>
              <span className="rounded px-1.5 py-0.5 text-[10px] font-medium uppercase bg-accent/15 text-accent">
                {c.copy_type || 'signal'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
              <span>Allocated: <span className="text-text-primary font-medium">${c.allocation_amount.toLocaleString()}</span></span>
              <span>PnL: <span className={clsx('font-medium', c.total_profit >= 0 ? 'text-buy' : 'text-sell')}>{c.total_profit >= 0 ? '+' : ''}${c.total_profit.toLocaleString()}</span></span>
              <span>ROI: <span className={clsx('font-medium', c.total_return_pct >= 0 ? 'text-buy' : 'text-sell')}>{c.total_return_pct >= 0 ? '+' : ''}{c.total_return_pct.toFixed(2)}%</span></span>
              <span>Trades: <span className="text-text-primary font-medium">{c.open_trades ?? 0} open</span> · <span className="text-text-primary font-medium">{c.closed_trades ?? 0} closed</span></span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openTrades(c)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-border-primary text-text-secondary hover:text-text-primary hover:border-accent transition-all"
            >
              Trades
            </button>
            {c.status === 'active' && (
              <button
                type="button"
                onClick={() => openRefill(c)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-accent text-accent hover:bg-accent hover:text-black disabled:opacity-50 transition-all"
              >
                + Refill
              </button>
            )}
            {(c.copy_type === 'pamm' || c.copy_type === 'mam') ? (
              <button
                type="button"
                disabled={stoppingId === c.id}
                onClick={() => withdrawManaged(c.id, c.provider_name)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-warning text-warning hover:bg-warning hover:text-white disabled:opacity-50 transition-all"
              >
                {stoppingId === c.id ? 'Withdrawing…' : 'Withdraw'}
              </button>
            ) : (
              <button
                type="button"
                disabled={stoppingId === c.id}
                onClick={() => stopCopy(c.id, c.provider_name)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-sell text-sell hover:bg-sell hover:text-white disabled:opacity-50 transition-all"
              >
                {stoppingId === c.id ? 'Stopping…' : 'Stop'}
              </button>
            )}
          </div>
        </div>
      ))}

      {/* Copy-trades history modal */}
      {tradesTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setTradesTarget(null)}>
          <div className="absolute inset-0 bg-bg-base/75 backdrop-blur-sm" />
          <div onClick={(e) => e.stopPropagation()} className="relative w-full max-w-2xl max-h-[85vh] overflow-hidden flex flex-col rounded-2xl bg-bg-secondary border border-border-glass">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border-primary">
              <div>
                <h3 className="text-sm font-semibold text-text-primary">Copy Trades — {tradesTarget.provider_name}</h3>
                {tradesData && (
                  <p className="text-xxs text-text-tertiary mt-0.5">
                    {tradesData.open_count} open · {tradesData.closed_count} closed
                    {typeof tradesData.your_ratio_pct === 'number' ? ` · your share ${tradesData.your_ratio_pct}%` : ''}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setTradesTarget(null)} className="text-text-tertiary hover:text-text-primary text-lg">✕</button>
            </div>
            <div className="overflow-y-auto p-4 space-y-4">
              {tradesLoading && <div className="flex justify-center py-10"><div className="w-6 h-6 border-2 border-buy border-t-transparent rounded-full animate-spin" /></div>}
              {!tradesLoading && tradesData && (() => {
                const pammShare = tradesData.copy_type === 'pamm';
                const pnlOf = (t: CopyTradeRow) => pammShare ? (t.your_share ?? 0) : (t.pnl ?? 0);
                const rows = [...tradesData.open_trades, ...tradesData.closed_trades];
                if (rows.length === 0) return <EmptyState message="No copy trades yet for this subscription" />;
                return (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-text-tertiary text-left">
                        <th className="py-1.5 font-medium">Symbol</th>
                        <th className="py-1.5 font-medium">Side</th>
                        <th className="py-1.5 font-medium text-right">Lots</th>
                        <th className="py-1.5 font-medium text-right">Open</th>
                        <th className="py-1.5 font-medium text-right">Close</th>
                        <th className="py-1.5 font-medium text-right">P&amp;L</th>
                        <th className="py-1.5 font-medium text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((t) => {
                        const pnl = pnlOf(t);
                        return (
                          <tr key={t.id} className="border-t border-border-primary/50">
                            <td className="py-1.5 text-text-primary font-medium">{t.symbol}</td>
                            <td className={clsx('py-1.5 font-medium uppercase', t.side === 'buy' ? 'text-buy' : 'text-sell')}>{t.side}</td>
                            <td className="py-1.5 text-right tabular-nums text-text-secondary">{t.lots}</td>
                            <td className="py-1.5 text-right tabular-nums text-text-secondary">{t.open_price}</td>
                            <td className="py-1.5 text-right tabular-nums text-text-secondary">{t.close_price ?? '—'}</td>
                            <td className={clsx('py-1.5 text-right tabular-nums font-medium', pnl >= 0 ? 'text-buy' : 'text-sell')}>{pnl >= 0 ? '+' : ''}{pnl.toFixed(2)}</td>
                            <td className="py-1.5 text-right">
                              <span className={clsx('px-1.5 py-0.5 rounded text-[10px] font-medium', t.status === 'open' ? 'bg-buy/20 text-buy' : 'bg-text-tertiary/20 text-text-tertiary')}>
                                {t.status === 'closed' && t.close_reason ? t.close_reason : t.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Refill Modal */}
      {refillTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => !refilling && setRefillTarget(null)}>
          <div className="absolute inset-0 bg-bg-base/75 backdrop-blur-sm" />
          <div onClick={(e) => e.stopPropagation()} className="relative w-full max-w-sm rounded-2xl bg-bg-secondary border border-border-glass p-6">
            <button type="button" onClick={() => setRefillTarget(null)} disabled={refilling} className="absolute top-3 right-3 text-text-tertiary hover:text-text-primary text-lg">✕</button>
            <h3 className="text-sm font-semibold text-text-primary mb-1">Refill — {refillTarget.provider_name}</h3>
            <p className="text-xxs text-text-tertiary mb-4">Add more funds from your wallet to this investment</p>

            <div className="rounded-lg border border-accent/30 bg-bg-primary p-3 mb-4 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">Wallet Balance</div>
                <div className="text-lg font-bold text-accent font-mono tabular-nums">${walletBal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
              </div>
              <button type="button" onClick={() => setRefillAmount(String(walletBal))} className="text-xs font-bold text-accent hover:underline">Max</button>
            </div>

            <div className="rounded-lg border border-border-glass bg-bg-primary p-3 mb-4 text-xs text-text-secondary">
              Current investment: <span className="text-text-primary font-semibold">${refillTarget.allocation_amount.toLocaleString()}</span>
            </div>

            <label className="block text-xs text-text-secondary mb-1">Refill Amount ($)</label>
            <input
              type="number" min="1" step="0.01" value={refillAmount}
              onChange={(e) => setRefillAmount(e.target.value)}
              placeholder="Enter amount"
              className="mb-4 w-full rounded-lg border border-border-primary bg-bg-primary px-3 py-2.5 text-sm text-text-primary placeholder:text-text-tertiary focus:border-accent/50 focus:outline-none"
            />

            <div className="flex gap-2">
              <button type="button" onClick={() => setRefillTarget(null)} disabled={refilling}
                className="flex-1 py-2.5 rounded-lg border border-border-glass text-xs font-semibold text-text-secondary hover:text-text-primary transition-colors disabled:opacity-50">
                Cancel
              </button>
              <button type="button" onClick={submitRefill} disabled={refilling || !refillAmount}
                className="flex-1 py-2.5 rounded-lg bg-accent text-black text-xs font-bold hover:bg-accent/90 disabled:opacity-50 transition-colors">
                {refilling ? 'Adding…' : 'Add Funds'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Main Page ─── */

