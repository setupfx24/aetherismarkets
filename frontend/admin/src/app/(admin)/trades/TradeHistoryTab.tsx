'use client';

import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { cn } from '@/lib/utils';
import { closeReasonInfo, CLOSE_REASON_CLASS } from '@/lib/closeReason';
import { Edit3, Loader2, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Position, PendingOrder, ClosedTrade, Tick, formatMoney, formatDate,
} from './_shared';
import { TableSkeleton, Pagination } from './_components';

interface TradeHistoryTabProps {
  histLoading: boolean;
  histPage: number;
  histPages: number;
  histTotal: number;
  history: ClosedTrade[];
  openEditHistory: (t: ClosedTrade) => void;
  pnlFilter: 'all' | 'profit' | 'loss';
  searchFilter: string;
  setHistPage: Dispatch<SetStateAction<number>>;
  setSelectedTrade: Dispatch<SetStateAction<ClosedTrade | null>>;
  sideFilter: 'all' | 'buy' | 'sell';
  symbolFilter: string;
}

export function TradeHistoryTab(p: TradeHistoryTabProps) {
  const {
    histLoading,
    histPage,
    histPages,
    histTotal,
    history,
    openEditHistory,
    pnlFilter,
    searchFilter,
    setHistPage,
    setSelectedTrade,
    sideFilter,
    symbolFilter,
  } = p;
  return (
            <div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1040px]">
                  <thead>
                    <tr className="border-b border-border-primary bg-bg-tertiary/40">
                      {['Closed', 'User', 'Symbol', 'Side', 'Lots', 'Open', 'Close', 'SL', 'TP', 'P&L', 'Reason', ''].map((c, ci) => (
                        <th key={c || `act${ci}`} className={cn('text-left px-4 py-2.5 text-xxs font-medium text-text-tertiary uppercase tracking-wide', ['Lots', 'Open', 'Close', 'SL', 'TP', 'P&L'].includes(c) && 'text-right')}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {!histLoading && history
                      .filter(t => {
                        if (searchFilter && !`${t.user_email || ''} ${t.account_number || ''}`.toLowerCase().includes(searchFilter.toLowerCase())) return false;
                        if (symbolFilter && !t.instrument_symbol?.toLowerCase().includes(symbolFilter.toLowerCase())) return false;
                        if (sideFilter !== 'all' && (t.side || '').toLowerCase() !== sideFilter) return false;
                        if (pnlFilter !== 'all') {
                          const pnl = Number(t.profit || 0);
                          if (pnlFilter === 'profit' && pnl <= 0) return false;
                          if (pnlFilter === 'loss' && pnl >= 0) return false;
                        }
                        return true;
                      })
                      .map(t => {
                      // Shared mapping — the old ternary here reported
                      // ai_strategy / algo_close / stop_out as "Manual".
                      const reasonInfo = closeReasonInfo(t.close_reason);
                      const reasonLabel = reasonInfo.short;
                      const reasonColor = CLOSE_REASON_CLASS[reasonInfo.tone];
                      // SL/TP cells: dim em-dash when not set, sell color
                      // for SL, buy color for TP — visually mirrors the
                      // Open Positions tab so admins read both views the
                      // same way.
                      const slDisplay = t.stop_loss != null ? t.stop_loss : '—';
                      const tpDisplay = t.take_profit != null ? t.take_profit : '—';
                      return (
                      <tr
                        key={t.id}
                        onClick={() => setSelectedTrade(t)}
                        className="border-b border-border-primary/50 transition-fast hover:bg-bg-hover cursor-pointer"
                        title="Click to see full trade details"
                      >
                        <td className="px-4 py-2.5 text-xxs text-text-tertiary font-mono tabular-nums">{formatDate(t.closed_at)}</td>
                        <td className="px-4 py-2.5 text-xs text-text-primary">{t.user_email || t.account_number || '—'}</td>
                        <td className="px-4 py-2.5 text-xs text-text-primary font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            {t.instrument_symbol}
                            {/* Origin tag: without it a strategy's trade was
                                indistinguishable from a hand-placed one once
                                closed. Backed by the ai_strategy_trades join. */}
                            {t.is_ai && (
                              <span className="rounded px-1 text-xxs font-semibold bg-violet-500/15 text-violet-500 leading-4">AI</span>
                            )}
                          </span>
                        </td>
                        <td className="px-4 py-2.5"><span className={cn('text-xs font-medium', t.side?.toLowerCase() === 'buy' ? 'text-buy' : 'text-sell')}>{t.side?.toUpperCase()}</span></td>
                        <td className="px-4 py-2.5 text-xs text-text-primary text-right font-mono tabular-nums">{t.lots}</td>
                        <td className="px-4 py-2.5 text-xs text-text-secondary text-right font-mono tabular-nums">{t.open_price}</td>
                        <td className="px-4 py-2.5 text-xs text-text-secondary text-right font-mono tabular-nums">{t.close_price}</td>
                        <td className={cn('px-4 py-2.5 text-xs text-right font-mono tabular-nums', t.stop_loss != null ? 'text-sell' : 'text-text-tertiary')}>{slDisplay}</td>
                        <td className={cn('px-4 py-2.5 text-xs text-right font-mono tabular-nums', t.take_profit != null ? 'text-buy' : 'text-text-tertiary')}>{tpDisplay}</td>
                        <td className={cn('px-4 py-2.5 text-xs text-right font-mono tabular-nums font-medium', (t.profit || 0) >= 0 ? 'text-success' : 'text-danger')}>
                          {(t.profit || 0) >= 0 ? '+' : ''}{formatMoney(t.profit)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className={cn('inline-flex px-2 py-0.5 rounded text-xxs font-semibold', reasonColor)}>{reasonLabel}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            onClick={(e) => { e.stopPropagation(); openEditHistory(t); }}
                            className="px-2 py-1 text-xxs font-medium text-text-secondary bg-bg-hover border border-border-primary rounded hover:text-buy hover:border-buy/30 transition-fast"
                            title="Edit closed trade"
                          >
                            <Edit3 size={11} className="inline mr-0.5" />Edit
                          </button>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {histLoading && <TableSkeleton cols={12} />}
              {!histLoading && history.length === 0 && (
                <div className="px-4 py-12 text-center text-xs text-text-tertiary">No closed trades</div>
              )}
              <Pagination page={histPage} pages={histPages} total={histTotal} onPageChange={setHistPage} />
            </div>
  );
}
