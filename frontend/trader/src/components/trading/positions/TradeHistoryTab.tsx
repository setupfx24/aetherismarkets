'use client';

import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import api from '@/lib/api/client';
import type { Dispatch, SetStateAction } from 'react';
import { grossPnl } from '@/lib/pnl';
import { tradeTypeChip } from '@/lib/closeReason';
import {
  type Position, type InstrumentInfo, type PendingOrder, type TradingAccount,
} from '@/stores/tradingStore';
import {
  RefreshCw, Download, Pencil, Check, X, Plus, ChevronRight,
  TrendingUp, TrendingDown, Layers, LayoutGrid, LayoutList, ArrowRight, Share2,
} from 'lucide-react';
import AnimatedPrice from '@/components/ui/AnimatedPrice';
import {
  ClosedTrade, CloseModal, SltpEdit, closeReasonBadge,
  estimatePositionMargin, partitionCloneLots, snapLotsForCloseFraction, formatLotsInput,
} from './_shared';
import { AiBadge, TerminalPositionStaticCard } from './_components';

interface TradeHistoryTabProps {
  getDigits: (symbol: string) => number;
  historyLoading: boolean;
  historyTrades: ClosedTrade[];
  positions: Position[];
  setSharePosition: Dispatch<SetStateAction<Position | null>>;
  setShareScope: Dispatch<SetStateAction<'open' | 'history' | null>>;
  tbodyRowClass: string;
  td: string;
  th: string;
  theadRowClass: string;
}

export function TradeHistoryTab(p: TradeHistoryTabProps) {
  const {
    getDigits,
    historyLoading,
    historyTrades,
    positions,
    setSharePosition,
    setShareScope,
    tbodyRowClass,
    td,
    th,
    theadRowClass,
  } = p;
  return (
              <div className="min-w-0 w-full flex-1 flex flex-col min-h-0 overflow-hidden">
                {historyLoading ? (
                  <div className="px-4 py-12 text-center text-text-tertiary animate-pulse text-sm flex-1 flex items-center justify-center min-h-[120px]">
                    Loading history…
                  </div>
                ) : (
                  <>
                  {/* Mobile card layout */}
                  <div className="md:hidden flex-1 overflow-y-auto space-y-2 p-2">
                    {historyTrades.length === 0 ? (
                      <div className="px-4 py-12 text-center text-sm text-text-tertiary">No trade history</div>
                    ) : (
                      historyTrades.map((trade) => {
                        const d = getDigits(trade.symbol);
                        const gross = trade.pnl || 0;
                        const charges = trade.commission || 0;
                        const swap = trade.swap || 0;
                        const exitBadge = closeReasonBadge(trade.close_reason, trade.close_price, d);
                        const typeChip = tradeTypeChip(trade.trade_type, trade.is_ai);
                        // Re-use the same Position shape that ShareTradeModal
                        // expects so a closed trade can be shared from this
                        // card too. Open positions had a share button on
                        // mobile but history rows didn't — feature parity.
                        const sharePos: Position = {
                          id: trade.id,
                          account_id: '',
                          symbol: trade.symbol,
                          side: trade.side as 'buy' | 'sell',
                          lots: trade.lots,
                          open_price: trade.open_price,
                          current_price: trade.close_price,
                          stop_loss: trade.stop_loss ?? undefined,
                          take_profit: trade.take_profit ?? undefined,
                          swap: 0,
                          commission: trade.commission || 0,
                          profit: trade.pnl || 0,
                          trade_type: trade.trade_type,
                          created_at: trade.close_time,
                        };
                        return (
                          <div key={trade.id} className="rounded-xl border border-border-glass bg-bg-secondary/40 p-3 space-y-2">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-bold text-text-primary">{trade.symbol}</span>
                                <span className={clsx('text-[10px] font-bold uppercase', trade.side === 'buy' ? 'text-buy' : 'text-sell')}>{trade.side}</span>
                                <span className={clsx('text-[10px] px-1.5 py-0.5 rounded-sm font-medium', typeChip.className)}>
                                  {typeChip.label}
                                </span>
                              </div>
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => { setShareScope(null); setSharePosition(sharePos); }}
                                  className="p-1 -m-1 rounded-md text-text-tertiary active:text-text-primary"
                                  aria-label="Share trade"
                                >
                                  <Share2 className="w-4 h-4" />
                                </button>
                                <span className="font-mono text-sm font-bold tabular-nums" style={{ color: gross >= 0 ? '#2962FF' : '#FF2440' }} title="Gross P&L (price only)">
                                  {gross >= 0 ? '+' : ''}${gross.toFixed(2)}
                                </span>
                              </div>
                            </div>
                            <div className="grid grid-cols-3 gap-x-3 gap-y-1 text-[11px]">
                              <div><span className="text-text-tertiary">Qty</span> <span className="text-text-primary font-mono">{trade.lots}</span></div>
                              <div><span className="text-text-tertiary">Open</span> <span className="text-text-primary font-mono">{trade.open_price.toFixed(d)}</span></div>
                              <div><span className="text-text-tertiary">Close</span> <span className="text-text-primary font-mono">{trade.close_price.toFixed(d)}</span></div>
                              <div>
                                <span className="text-text-tertiary">SL</span>{' '}
                                <span className={clsx('font-mono', trade.stop_loss != null ? 'text-sell' : 'text-text-tertiary')}>
                                  {trade.stop_loss != null ? trade.stop_loss.toFixed(d) : '—'}
                                </span>
                              </div>
                              <div>
                                <span className="text-text-tertiary">TP</span>{' '}
                                <span className={clsx('font-mono', trade.take_profit != null ? 'text-buy' : 'text-text-tertiary')}>
                                  {trade.take_profit != null ? trade.take_profit.toFixed(d) : '—'}
                                </span>
                              </div>
                              <div>
                                <span className="text-text-tertiary">Comm.</span>{' '}
                                <span className="text-text-primary font-mono">-${Math.abs(charges).toFixed(2)}</span>
                              </div>
                              <div>
                                <span className="text-text-tertiary">Swap</span>{' '}
                                <span className="text-text-primary font-mono">{swap >= 0 ? '+' : '-'}${Math.abs(swap).toFixed(2)}</span>
                              </div>
                              <div>
                                <span className={clsx('inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide', exitBadge.className)}>
                                  {exitBadge.label}
                                </span>
                              </div>
                            </div>
                            <div className="text-[10px] text-text-tertiary pt-1 border-t border-border-glass/40">
                              {new Date(trade.close_time).toLocaleString()}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                  {/* Desktop table layout */}
                  <div className="hidden md:block w-full min-w-0 overflow-auto flex-1 min-h-0">
                  <table className="w-full min-w-[1020px] border-collapse">
                    <thead>
                      <tr className={theadRowClass}>
                        <th className={th}>Symbol</th>
                        <th className={th}>Type</th>
                        <th className={th}>Side</th>
                        <th className={th}>Qty</th>
                        <th className={th}>Open</th>
                        <th className={th}>Close</th>
                        <th className={th}>SL</th>
                        <th className={th}>TP</th>
                        <th className={th}>Comm.</th>
                        <th className={th}>Swap</th>
                        <th className={th}>
                          <span className="block">P&amp;L</span>
                        </th>
                        <th className={th}>
                          <span className="block">Reason</span>
                        </th>
                        <th className={th}>Closed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyTrades.map((trade) => {
                        const d = getDigits(trade.symbol);
                        const gross = trade.pnl || 0;
                        const charges = trade.commission || 0;
                        const swap = trade.swap || 0;
                        const exitBadge = closeReasonBadge(trade.close_reason, trade.close_price, d);
                        const typeChip = tradeTypeChip(trade.trade_type, trade.is_ai);
                        return (
                          <tr key={trade.id} className={tbodyRowClass}>
                            <td className={clsx(td, 'font-bold')}>{trade.symbol}</td>
                            <td className={td}>
                              <span className={clsx('text-[10px] px-1.5 py-0.5 rounded-sm font-medium', typeChip.className)}>
                                {typeChip.label}
                              </span>
                            </td>
                            <td className={td}>
                              <span
                                className={clsx(
                                  'font-bold uppercase',
                                  trade.side === 'buy' ? 'text-buy' : 'text-sell',
                                )}
                              >
                                {trade.side}
                              </span>
                            </td>
                            <td className={td}>{trade.lots}</td>
                            <td className={clsx(td, 'font-mono')}>{trade.open_price.toFixed(d)}</td>
                            <td className={clsx(td, 'font-mono')}>{trade.close_price.toFixed(d)}</td>
                            <td className={clsx(td, 'font-mono', trade.stop_loss != null ? 'text-sell' : 'text-text-tertiary')}>
                              {trade.stop_loss != null ? trade.stop_loss.toFixed(d) : '—'}
                            </td>
                            <td className={clsx(td, 'font-mono', trade.take_profit != null ? 'text-buy' : 'text-text-tertiary')}>
                              {trade.take_profit != null ? trade.take_profit.toFixed(d) : '—'}
                            </td>
                            <td className={clsx(td, 'font-mono text-text-secondary tabular-nums')} title="Commission">
                              -${Math.abs(charges).toFixed(2)}
                            </td>
                            <td className={clsx(td, 'font-mono text-text-secondary tabular-nums')} title="Swap">
                              {swap >= 0 ? '+' : '-'}${Math.abs(swap).toFixed(2)}
                            </td>
                            <td className={clsx(td, 'font-mono font-bold tabular-nums')} style={{ color: gross >= 0 ? '#2962FF' : '#FF2440' }} title="Gross P&L (price only)">
                              {gross >= 0 ? '+' : ''}${gross.toFixed(2)}
                            </td>
                            <td className={td}>
                              <span
                                className={clsx(
                                  'inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide',
                                  exitBadge.className,
                                )}
                              >
                                {exitBadge.label}
                              </span>
                            </td>
                            <td className={clsx(td, 'text-[10px] text-text-tertiary')}>
                              {new Date(trade.close_time).toLocaleString()}
                            </td>
                          </tr>
                        );
                      })}
                      {historyTrades.length === 0 && (
                        <tr>
                          <td colSpan={13} className="px-4 py-12 text-center text-sm text-text-tertiary">
                            No trade history
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  </div>
                  </>
                )}
              </div>
  );
}
