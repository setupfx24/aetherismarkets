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

interface OpenPositionsTabProps {
  bookFilter: 'all' | 'A' | 'B';
  bookFlipping: string | null;
  openCloseModal: (pos: Position) => void;
  openModifyModal: (pos: Position) => void;
  pnlFilter: 'all' | 'profit' | 'loss';
  posLoading: boolean;
  posPage: number;
  posPages: number;
  posTotal: number;
  positions: Position[];
  pricesRef: React.MutableRefObject<Record<string, Tick>>;
  searchFilter: string;
  setBook: (p: Position, target: 'A' | 'B') => void | Promise<void>;
  setBookFilter: Dispatch<SetStateAction<'all' | 'A' | 'B'>>;
  setPosPage: Dispatch<SetStateAction<number>>;
  sideFilter: 'all' | 'buy' | 'sell';
  symbolFilter: string;
}

export function OpenPositionsTab(p: OpenPositionsTabProps) {
  const {
    bookFilter,
    bookFlipping,
    openCloseModal,
    openModifyModal,
    pnlFilter,
    posLoading,
    posPage,
    posPages,
    posTotal,
    positions,
    pricesRef,
    searchFilter,
    setBook,
    setBookFilter,
    setPosPage,
    sideFilter,
    symbolFilter,
  } = p;
  return (
            <div>
              {/* Centered A-Book / B-Book view filter. Sits above the table
                  in addition to the per-row A/B toggle. Filters the open
                  positions to one book; clicking the active button clears it. */}
              <div className="flex justify-center py-3 border-b border-border-primary">
                <div className="inline-flex rounded-lg border border-border-primary overflow-hidden">
                  <button
                    onClick={() => setBookFilter('A')}
                    className={cn(
                      'px-4 py-1.5 text-xs font-bold uppercase tracking-wide transition-fast border-r border-border-primary',
                      bookFilter === 'A'
                        ? 'text-info bg-info/15'
                        : 'text-text-secondary bg-bg-hover hover:text-text-primary hover:bg-bg-active',
                    )}
                  >
                    A-Book Trades
                  </button>
                  <button
                    onClick={() => setBookFilter('B')}
                    className={cn(
                      'px-4 py-1.5 text-xs font-bold uppercase tracking-wide transition-fast',
                      bookFilter === 'B'
                        ? 'text-warning bg-warning/15'
                        : 'text-text-secondary bg-bg-hover hover:text-text-primary hover:bg-bg-active',
                    )}
                  >
                    B-Book Trades
                  </button>
                </div>
                {bookFilter !== 'all' && (
                  <button
                    onClick={() => setBookFilter('all')}
                    className="ml-2 px-3 py-1.5 text-xs font-medium text-text-tertiary hover:text-text-primary transition-fast"
                    title="Show all trades"
                  >
                    Show all
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border-primary bg-bg-tertiary/40">
                      {['User', 'Symbol', 'Side', 'Lots', 'Open', 'Current', 'Spread', 'P&L', 'Comm.', 'SL', 'TP', 'Opened', ''].map(c => (
                        <th key={c} className="text-left px-3 py-2 text-xxs font-medium text-text-tertiary uppercase tracking-wide whitespace-nowrap">{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {!posLoading && positions
                      .filter(p => {
                        if (searchFilter && !`${p.user_email || ''} ${p.account_number || ''}`.toLowerCase().includes(searchFilter.toLowerCase())) return false;
                        if (symbolFilter && !p.instrument_symbol?.toLowerCase().includes(symbolFilter.toLowerCase())) return false;
                        if (bookFilter !== 'all' && (p.book_type || 'B').toUpperCase() !== bookFilter) return false;
                        if (sideFilter !== 'all' && (p.side || '').toLowerCase() !== sideFilter) return false;
                        if (pnlFilter !== 'all') {
                          const pnl = Number(p.profit || 0);
                          if (pnlFilter === 'profit' && pnl <= 0) return false;
                          if (pnlFilter === 'loss' && pnl >= 0) return false;
                        }
                        return true;
                      })
                      .map(p => {
                      const tick = p.instrument_symbol ? pricesRef.current[p.instrument_symbol] : null;
                      const isBuy = p.side?.toLowerCase() === 'buy';
                      const currentPrice = tick ? (isBuy ? tick.bid : tick.ask) : null;
                      // Spread in POINTS + price precision from the instrument's
                      // own pip_size/digits (surfaced by the API), matching the
                      // trader terminal. The old ×100000 / toFixed(5) assumed a
                      // 5-digit FX pair, so it inflated gold's spread 1000×
                      // (XAUUSD 150 pts shown as 150000) and over-padded price.
                      const digits = p.digits ?? 5;
                      const pipSize = p.pip_size ?? (digits >= 4 ? 0.0001 : 0.01);
                      const spread = tick ? Math.round((tick.ask - tick.bid) / pipSize).toString() : '—';
                      // Authoritative value from the API (admin's
                      // trade_service.list_positions surfaces the DB
                      // contract_size). Fallback table is for legacy
                      // rows where the instrument was deleted —
                      // silver fixed from 50 → 5000 to match the
                      // standard XAG/USD contract.
                      const contractSize = p.contract_size
                        ?? (p.instrument_symbol?.match(/BTC|ETH/) ? 1
                          : p.instrument_symbol?.match(/XAU/) ? 100
                          : p.instrument_symbol?.match(/XAG/) ? 5000
                          : p.instrument_symbol?.match(/OIL/) ? 1000
                          : p.instrument_symbol?.match(/US30|US500|NAS/) ? 1
                          : 100000);
                      const livePnl = currentPrice
                        ? (isBuy ? (currentPrice - p.open_price) : (p.open_price - currentPrice)) * p.lots * contractSize
                        : p.profit || 0;
                      return (
                      <tr key={p.id} className={cn('border-b border-border-primary/50 transition-fast hover:bg-bg-hover', livePnl > 0 && 'bg-success/[0.03]', livePnl < 0 && 'bg-danger/[0.03]')}>
                        <td className="px-3 py-2 text-xs text-text-primary truncate max-w-[160px]" title={p.user_email || ''}>{p.user_email || p.account_number || '—'}</td>
                        <td className="px-3 py-2 text-xs text-text-primary font-semibold">{p.instrument_symbol}</td>
                        <td className="px-3 py-2"><span className={cn('text-xs font-bold', isBuy ? 'text-buy' : 'text-sell')}>{p.side?.toUpperCase()}</span></td>
                        <td className="px-3 py-2 text-xs text-text-primary font-mono tabular-nums">{p.lots}</td>
                        <td className="px-3 py-2 text-xs text-text-secondary font-mono tabular-nums">{p.open_price}</td>
                        <td className="px-3 py-2 text-xs text-text-primary font-mono tabular-nums font-medium">{currentPrice != null ? currentPrice.toFixed(digits) : '—'}</td>
                        <td className="px-3 py-2 text-xxs text-text-tertiary font-mono tabular-nums">{spread}</td>
                        <td className={cn('px-3 py-2 text-xs font-mono tabular-nums font-bold', livePnl >= 0 ? 'text-success' : 'text-danger')}>
                          {livePnl >= 0 ? '+' : ''}{formatMoney(livePnl)}
                        </td>
                        <td className="px-3 py-2 text-xxs text-text-tertiary font-mono tabular-nums">{p.commission ? formatMoney(p.commission) : '0'}</td>
                        <td className="px-3 py-2 text-xs text-sell font-mono tabular-nums">{p.stop_loss != null ? p.stop_loss : '—'}</td>
                        <td className="px-3 py-2 text-xs text-buy font-mono tabular-nums">{p.take_profit != null ? p.take_profit : '—'}</td>
                        <td className="px-3 py-2 text-xxs text-text-tertiary whitespace-nowrap">{formatDate(p.created_at)}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            {/* A / B book toggle straight from the trade row — two
                                explicit buttons instead of one flip. The active book
                                is highlighted; clicking the other routes the owner's
                                whole book (per-user) after a confirm. */}
                            {p.user_id && !p.is_demo && (
                              <div
                                className="inline-flex rounded border border-border-primary overflow-hidden shrink-0"
                                title="Route this user's trades (per-user — moves ALL of their trades)"
                              >
                                {(['A', 'B'] as const).map((bk) => {
                                  const active = (p.book_type || 'B').toUpperCase() === bk;
                                  return (
                                    <button
                                      key={bk}
                                      onClick={() => setBook(p, bk)}
                                      disabled={bookFlipping === p.id}
                                      title={active ? `Currently ${bk}-Book` : `Move this user to ${bk}-Book`}
                                      className={cn(
                                        'px-2.5 py-1 text-xxs font-bold uppercase tracking-wide transition-fast disabled:opacity-50',
                                        bk === 'A' && 'border-r border-border-primary',
                                        active
                                          ? (bk === 'A'
                                              ? 'text-info bg-info/15'
                                              : 'text-warning bg-warning/15')
                                          : 'text-text-tertiary bg-bg-hover hover:text-text-secondary hover:bg-bg-active',
                                      )}
                                    >
                                      {bookFlipping === p.id && active
                                        ? <Loader2 size={11} className="inline animate-spin" />
                                        : `${bk} Book`}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                            {p.is_lp_forwarded ? (
                              <span
                                className="px-2 py-1 text-xxs font-bold uppercase tracking-wide text-info bg-info/10 border border-info/30 rounded"
                                title="A-book trade — forwarded to LP, admin cannot edit"
                              >
                                LP
                              </span>
                            ) : (
                              <button onClick={() => openModifyModal(p)} className="px-2 py-1 text-xxs font-medium text-text-secondary bg-bg-hover border border-border-primary rounded hover:text-buy hover:border-buy/30 transition-fast" title="Edit Trade">
                                <Edit3 size={11} className="inline mr-0.5" />Edit
                              </button>
                            )}
                            <button onClick={() => openCloseModal(p)} className="px-2 py-1 text-xxs font-medium text-sell bg-sell/10 border border-sell/20 rounded hover:bg-sell/20 transition-fast" title="Close Position">
                              <Trash2 size={11} className="inline mr-0.5" />Close
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {posLoading && <TableSkeleton cols={13} />}
              {!posLoading && positions.length === 0 && (
                <div className="px-4 py-12 text-center text-xs text-text-tertiary">No open positions</div>
              )}
              <Pagination page={posPage} pages={posPages} total={posTotal} onPageChange={setPosPage} />
            </div>
  );
}
