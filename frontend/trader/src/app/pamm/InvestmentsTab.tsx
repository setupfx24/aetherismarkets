'use client';

import type { Dispatch, SetStateAction } from 'react';
import { clsx } from 'clsx';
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

interface InvestmentsTabProps {
  allocLoading: boolean;
  allocTrades: Record<string, { open_trades: any[]; closed_trades: any[]; your_ratio_pct: number }>;
  allocations: MyAllocation[];
  expandedAlloc: string | null;
  openRefill: (a: MyAllocation) => void;
  setActiveTab: Dispatch<SetStateAction<Tab>>;
  setWithdrawTarget: Dispatch<SetStateAction<MyAllocation | null>>;
  summary: AllocationSummary | null;
  toggleAllocTrades: (alloc: MyAllocation) => void | Promise<void>;
  tradesLoading: string | null;
}

export function InvestmentsTab(p: InvestmentsTabProps) {
  const {
    allocLoading,
    allocTrades,
    allocations,
    expandedAlloc,
    openRefill,
    setActiveTab,
    setWithdrawTarget,
    summary,
    toggleAllocTrades,
    tradesLoading,
  } = p;
  return (
          <>
            {allocLoading && <div className="flex items-center justify-center py-20"><Spinner /></div>}
            {!allocLoading && (
              <>
                {summary && allocations.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      { label: 'Total Invested', value: `$${fmt(summary.total_invested)}`, color: undefined },
                      { label: 'Current Value', value: `$${fmt(summary.total_current_value)}`, color: undefined },
                      { label: 'Total P&L', value: `${summary.total_pnl >= 0 ? '+' : ''}$${fmt(summary.total_pnl)}`, color: summary.total_pnl >= 0 ? 'text-[#E94E1B]' : 'text-red-400' },
                      { label: 'P&L %', value: `${summary.overall_pnl_pct >= 0 ? '+' : ''}${summary.overall_pnl_pct.toFixed(2)}%`, color: summary.overall_pnl_pct >= 0 ? 'text-[#E94E1B]' : 'text-red-400' },
                    ].map((s) => (
                      <div key={s.label} className="bg-card border border-border-primary rounded-xl px-4 py-3 shadow-[0_2px_12px_rgba(0,0,0,0.06)]">
                        <p className="text-[10px] text-text-tertiary mb-1">{s.label}</p>
                        <p className={clsx('text-sm font-bold tabular-nums', s.color ?? 'text-text-primary')}>{s.value}</p>
                      </div>
                    ))}
                  </div>
                )}

                {allocations.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-24 text-center">
                    <div className="w-16 h-16 rounded-2xl bg-bg-secondary border border-border-primary flex items-center justify-center mb-4">
                      <Wallet size={24} className="text-text-tertiary" />
                    </div>
                    <p className="text-text-primary font-medium">No active investments</p>
                    <p className="text-sm text-text-tertiary mt-1">Browse managers and invest to get started</p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('browse')}
                      className="mt-4 px-4 py-2 rounded-lg bg-[#E94E1B] text-white text-xs font-bold hover:bg-[#C73E11] transition-colors"
                    >
                      Browse Managers
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {allocations.map((a) => (
                      <div key={a.id} className="bg-card border border-border-primary rounded-xl p-5 flex flex-col hover:border-accent/20 shadow-[0_2px_12px_rgba(0,0,0,0.06)] transition-colors">
                        <div className="flex items-start justify-between gap-2 mb-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-text-primary truncate">{a.manager_name}</p>
                            <div className="mt-1"><TypeBadge type={a.master_type} /></div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {a.status === 'active' && (
                              <button
                                type="button"
                                onClick={() => openRefill(a)}
                                className="px-2.5 py-1 text-xs font-medium rounded-lg border border-[#E94E1B]/40 text-[#E94E1B] hover:bg-[#E94E1B]/10 transition-colors"
                              >
                                + Refill
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setWithdrawTarget(a)}
                              className="px-2.5 py-1 text-xs font-medium rounded-lg border border-red-500/30 text-red-400 hover:bg-red-500/10 transition-colors"
                            >
                              Withdraw
                            </button>
                          </div>
                        </div>

                        <div className="space-y-2 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-text-tertiary">Invested</span>
                            <span className="text-text-primary font-semibold tabular-nums">${fmt(a.allocation_amount)}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-text-tertiary">Current Value</span>
                            <span className="text-text-primary font-semibold tabular-nums">${fmt(a.current_value)}</span>
                          </div>
                          <div className="flex items-center justify-between pt-2 border-t border-border-primary">
                            <span className="text-text-tertiary">Total P&L</span>
                            <div className="text-right">
                              <p className="font-bold tabular-nums"><PnlText value={a.total_pnl} /></p>
                              <p className="text-[10px] tabular-nums"><PnlText value={a.pnl_pct} suffix="%" /></p>
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-text-tertiary">Realized</span>
                            <span className={a.realized_pnl >= 0 ? 'text-[#E94E1B]/70' : 'text-red-400/70'}>${fmt(Math.abs(a.realized_pnl))}</span>
                          </div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-text-tertiary">Unrealized</span>
                            <span className={a.unrealized_pnl >= 0 ? 'text-[#E94E1B]/70' : 'text-red-400/70'}>${fmt(Math.abs(a.unrealized_pnl))}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between mt-3 pt-3 border-t border-border-primary text-[10px] text-text-tertiary">
                          <span>Fee: {a.performance_fee_pct}%</span>
                          <span>Joined {new Date(a.joined_at).toLocaleDateString()}</span>
                        </div>

                        {a.master_type === 'pamm' && (
                          <button
                            type="button"
                            onClick={() => void toggleAllocTrades(a)}
                            className="mt-3 w-full text-center text-xs font-semibold text-[#E94E1B] hover:bg-[#E94E1B]/10 rounded-lg py-2 transition-colors"
                          >
                            {expandedAlloc === a.id ? 'Hide Master Trades' : 'View Master Trades'}
                          </button>
                        )}

                        {expandedAlloc === a.id && a.master_type === 'pamm' && (
                          <div className="mt-3 pt-3 border-t border-border-primary max-h-64 overflow-y-auto">
                            {tradesLoading === a.id ? (
                              <div className="flex justify-center py-4"><Spinner /></div>
                            ) : allocTrades[a.id] ? (
                              (() => {
                                /* Extract once so TS narrows the Record access. */
                                const alloc = allocTrades[a.id]!;
                                return (
                                  <div className="space-y-2">
                                    <p className="text-[10px] text-text-tertiary mb-1">
                                      Your pool share: <span className="font-mono text-text-primary">{alloc.your_ratio_pct.toFixed(2)}%</span>
                                    </p>
                                    {[...alloc.open_trades, ...alloc.closed_trades].length === 0 ? (
                                      <p className="text-[11px] text-text-tertiary text-center py-3">Master has no trades yet</p>
                                    ) : (
                                      <>
                                        {alloc.open_trades.map((t: any) => (
                                          <TradeRow key={t.id} t={t} />
                                        ))}
                                        {alloc.closed_trades.map((t: any) => (
                                          <TradeRow key={t.id} t={t} />
                                        ))}
                                      </>
                                    )}
                                  </div>
                                );
                              })()
                            ) : (
                              <p className="text-[11px] text-text-tertiary text-center py-3">No data</p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
  );
}
