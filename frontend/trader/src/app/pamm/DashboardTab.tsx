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

interface DashboardTabProps {
  dashLoading: boolean;
  investors: MasterInvestor[];
  performance: MasterPerformance | null;
  setActiveTab: Dispatch<SetStateAction<Tab>>;
}

export function DashboardTab(p: DashboardTabProps) {
  const {
    dashLoading,
    investors,
    performance,
    setActiveTab,
  } = p;
  return (
          <>
            {dashLoading && <div className="flex items-center justify-center py-20"><Spinner /></div>}
            {!dashLoading && !performance && (
              <div className="flex flex-col items-center justify-center py-24 text-center">
                <div className="w-16 h-16 rounded-2xl bg-bg-secondary border border-border-primary flex items-center justify-center mb-4">
                  <BarChart2 size={24} className="text-text-tertiary" />
                </div>
                <p className="text-text-primary font-medium">No manager dashboard available</p>
                <p className="text-sm text-text-tertiary mt-1">Apply as a PAMM manager to access this tab</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('apply')}
                  className="mt-4 px-4 py-2 rounded-lg bg-[#E94E1B] text-white text-xs font-bold hover:bg-[#C73E11] transition-colors"
                >
                  Apply Now
                </button>
              </div>
            )}
            {!dashLoading && performance && (
              <div className="space-y-6">
                {/* Stats */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'Total AUM', value: `$${fmt(performance.total_aum)}`, color: undefined },
                    { label: 'Investors', value: `${performance.total_investors} / ${performance.max_investors}`, color: undefined },
                    { label: 'Fee Earnings', value: `$${fmt(performance.fee_earnings)}`, color: 'text-[#E94E1B]' },
                    { label: 'Total ROI', value: `${performance.total_return_pct >= 0 ? '+' : ''}${performance.total_return_pct.toFixed(2)}%`, color: performance.total_return_pct >= 0 ? 'text-[#E94E1B]' : 'text-red-400' },
                  ].map((s) => (
                    <div key={s.label} className="bg-card border border-border-primary rounded-xl px-4 py-4 shadow-[0_2px_12px_rgba(0,0,0,0.06)]">
                      <p className="text-[10px] text-text-tertiary mb-1">{s.label}</p>
                      <p className={clsx('text-base font-bold tabular-nums', s.color ?? 'text-text-primary')}>{s.value}</p>
                    </div>
                  ))}
                </div>

                {/* Investor list */}
                <div className="bg-card border border-border-primary rounded-xl overflow-hidden shadow-[0_2px_12px_rgba(0,0,0,0.06)]">
                  <div className="px-4 py-3 border-b border-border-primary">
                    <p className="text-sm font-semibold text-text-primary">Investors ({investors.length})</p>
                  </div>
                  {investors.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <Users size={20} className="text-text-tertiary mb-2" />
                      <p className="text-sm text-text-tertiary">No investors yet</p>
                    </div>
                  ) : (
                    <>
                      {/* Desktop table */}
                      <div className="hidden sm:block overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border-primary text-text-tertiary text-left">
                              <th className="px-4 py-2.5 font-medium">Investor</th>
                              <th className="px-4 py-2.5 font-medium text-right">Invested</th>
                              <th className="px-4 py-2.5 font-medium text-right">P&L</th>
                              <th className="px-4 py-2.5 font-medium text-right">Share %</th>
                              <th className="px-4 py-2.5 font-medium">Type</th>
                              <th className="px-4 py-2.5 font-medium">Joined</th>
                            </tr>
                          </thead>
                          <tbody>
                            {investors.map((inv) => (
                              <tr key={inv.id} className="border-b border-border-primary last:border-0 hover:bg-bg-hover">
                                <td className="px-4 py-3">
                                  <p className="text-text-primary font-medium">{inv.user_name}</p>
                                  <p className="text-text-tertiary text-[10px]">{inv.account_number}</p>
                                </td>
                                <td className="px-4 py-3 text-right text-text-primary tabular-nums">${fmt(inv.allocated)}</td>
                                <td className="px-4 py-3 text-right tabular-nums">
                                  <PnlText value={inv.pnl} />
                                  <p className="text-[10px]"><PnlText value={inv.pnl_pct} suffix="%" /></p>
                                </td>
                                <td className="px-4 py-3 text-right text-text-primary tabular-nums">{inv.share_pct.toFixed(1)}%</td>
                                <td className="px-4 py-3"><TypeBadge type={inv.copy_type} /></td>
                                <td className="px-4 py-3 text-text-tertiary">{new Date(inv.joined_at).toLocaleDateString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {/* Mobile cards */}
                      <div className="sm:hidden divide-y divide-border-primary">
                        {investors.map((inv) => (
                          <div key={inv.id} className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm text-text-primary font-medium truncate">{inv.user_name}</p>
                              <p className="text-[10px] text-text-tertiary">{inv.account_number} · {new Date(inv.joined_at).toLocaleDateString()}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-xs font-semibold text-text-primary">${fmt(inv.allocated)}</p>
                              <p className="text-[11px]"><PnlText value={inv.pnl} /></p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>

                {/* Monthly breakdown */}
                {performance.monthly_breakdown.length > 0 && (
                  <div className="bg-card border border-border-primary rounded-xl overflow-hidden shadow-[0_2px_12px_rgba(0,0,0,0.06)]">
                    <div className="px-4 py-3 border-b border-border-primary">
                      <p className="text-sm font-semibold text-text-primary">Monthly Performance</p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border-primary text-text-tertiary text-left">
                            <th className="px-4 py-2.5 font-medium">Month</th>
                            <th className="px-4 py-2.5 font-medium text-right">Profit</th>
                            <th className="px-4 py-2.5 font-medium text-right">Cumulative</th>
                          </tr>
                        </thead>
                        <tbody>
                          {performance.monthly_breakdown.map((row) => (
                            <tr key={row.month} className="border-b border-border-primary last:border-0 hover:bg-bg-hover">
                              <td className="px-4 py-3 text-text-primary">{row.month}</td>
                              <td className="px-4 py-3 text-right tabular-nums"><PnlText value={row.profit} /></td>
                              <td className="px-4 py-3 text-right tabular-nums text-text-secondary">${fmt(row.cumulative)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
  );
}
