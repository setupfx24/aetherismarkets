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

interface OpenPositionsTabProps {
  accountLabel: (accountId: string) => string;
  activeAccount: TradingAccount | null;
  aiPositionIds: Set<string>;
  getDigits: (symbol: string) => number;
  instruments: InstrumentInfo[];
  isTerminal: boolean;
  positions: Position[];
  saveSltpEdit: () => void | Promise<void>;
  setCloseModal: Dispatch<SetStateAction<CloseModal>>;
  setSharePosition: Dispatch<SetStateAction<Position | null>>;
  setShareScope: Dispatch<SetStateAction<'open' | 'history' | null>>;
  setSltpEdit: Dispatch<SetStateAction<SltpEdit>>;
  sltpEdit: SltpEdit;
  sltpSaving: boolean;
  tbodyRowClass: string;
  td: string;
  tdNum: string;
  terminalOpenCardView: boolean;
  th: string;
  thNum: string;
  theadRowClass: string;
}

export function OpenPositionsTab(p: OpenPositionsTabProps) {
  const {
    accountLabel,
    activeAccount,
    aiPositionIds,
    getDigits,
    instruments,
    isTerminal,
    positions,
    saveSltpEdit,
    setCloseModal,
    setSharePosition,
    setShareScope,
    setSltpEdit,
    sltpEdit,
    sltpSaving,
    tbodyRowClass,
    td,
    tdNum,
    terminalOpenCardView,
    th,
    thNum,
    theadRowClass,
  } = p;
  return (
              <div className="min-w-0 w-full flex-1 flex flex-col min-h-0">
                {isTerminal && terminalOpenCardView ? (
                  <div className="flex-1 overflow-y-auto min-h-0 p-2 sm:p-3">
                    {positions.length === 0 ? (
                      <div className="px-4 py-12 text-center text-sm text-text-tertiary">No open positions</div>
                    ) : (
                      <div className="flex flex-wrap gap-2 content-start items-start">
                        {positions.map((pos) => {
                          const d = getDigits(pos.symbol);
                          const lev = activeAccount?.leverage ?? 100;
                          const m = estimatePositionMargin(pos, instruments, lev);
                          const inst = instruments.find((i) => i.symbol === pos.symbol);
                          const notional =
                            inst != null ? pos.lots * inst.contract_size * pos.open_price : null;
                          const marginExposureLine =
                            m != null && notional != null
                              ? `$${m.toFixed(2)} / $${notional.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
                              : notional != null
                                ? `— / $${notional.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
                                : '— / —';
                          const swapsFeeLine =
                            pos.swap === 0
                              ? `— / $${pos.commission.toFixed(2)}`
                              : `$${pos.swap.toFixed(2)} / $${pos.commission.toFixed(2)}`;

                          return (
                            <TerminalPositionStaticCard
                              key={pos.id}
                              pos={pos}
                              digits={d}
                              marginExposureLine={marginExposureLine}
                              swapsFeeLine={swapsFeeLine}
                              isAi={aiPositionIds.has(pos.id)}
                              onCloseFull={() =>
                                setCloseModal({
                                  id: pos.id,
                                  symbol: pos.symbol,
                                  side: pos.side,
                                  lots: pos.lots,
                                  closeLots: String(pos.lots),
                                  selectedPct: 100,
                                })
                              }
                              onPartialClose={() => {
                                const partLots = partitionCloneLots(pos, instruments);
                                if (partLots >= pos.lots - 1e-12) {
                                  toast.error('Position too small for partial close');
                                  return;
                                }
                                setCloseModal({
                                  id: pos.id,
                                  symbol: pos.symbol,
                                  side: pos.side,
                                  lots: pos.lots,
                                  closeLots: String(partLots),
                                  selectedPct: null,
                                });
                              }}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                {/* Mobile card layout */}
                <div className="md:hidden flex-1 overflow-y-auto space-y-2 p-2">
                  {positions.length === 0 ? (
                    <div className="px-4 py-12 text-center text-sm text-text-tertiary">No open positions</div>
                  ) : (
                    positions.map((pos) => {
                      const d = getDigits(pos.symbol);
                      const gross = grossPnl(pos);
                      const charges = pos.commission || 0;
                      const swap = pos.swap || 0;
                      return (
                        <div key={pos.id} className="rounded-xl border border-border-glass bg-bg-secondary/40 p-3 space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold text-text-primary">{pos.symbol}</span>
                              {aiPositionIds.has(pos.id) && <AiBadge />}
                              <span className={clsx('text-[10px] font-bold uppercase', pos.side === 'buy' ? 'text-buy' : 'text-sell')}>{pos.side}</span>
                              <span className={clsx('text-[10px] px-1.5 py-0.5 rounded-sm font-medium', tradeTypeChip(pos.trade_type, aiPositionIds.has(pos.id)).className)}>
                                {tradeTypeChip(pos.trade_type, aiPositionIds.has(pos.id)).label}
                              </span>
                            </div>
                            <span className="font-mono text-sm font-bold tabular-nums" style={{ color: gross >= 0 ? '#2962FF' : '#FF2440' }} title="Gross P&L (price only)">
                              {gross >= 0 ? '+' : ''}${gross.toFixed(2)}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-x-3 gap-y-1 text-[11px]">
                            <div><span className="text-text-tertiary">Qty</span> <span className="text-text-primary font-mono">{pos.lots}</span></div>
                            <div><span className="text-text-tertiary">Open</span> <span className="text-text-primary font-mono">{pos.open_price.toFixed(d)}</span></div>
                            <div><span className="text-text-tertiary">Now</span> <AnimatedPrice value={pos.current_price} digits={d} className="text-text-primary font-mono" /></div>
                            <div><span className="text-text-tertiary">Comm.</span> <span className="text-text-primary font-mono">-${Math.abs(charges).toFixed(2)}</span></div>
                            <div><span className="text-text-tertiary">Swap</span> <span className="text-text-primary font-mono">{swap >= 0 ? '+' : '-'}${Math.abs(swap).toFixed(2)}</span></div>
                            <div><span className="text-text-tertiary">Acct</span> <span className="text-text-secondary">{accountLabel(pos.account_id)}</span></div>
                          </div>
                          <div className="flex items-center justify-between pt-1 border-t border-border-glass/40">
                            <div className="text-[10px]">
                              {sltpEdit && sltpEdit.positionId === pos.id ? (
                                <div className="flex items-center gap-2 flex-wrap">
                                  <div className="flex items-center gap-1">
                                    <span className="text-text-tertiary">SL:</span>
                                    <input type="number" step="0.00001" value={sltpEdit.sl} onChange={(e) => setSltpEdit({ ...sltpEdit, sl: e.target.value })} className="w-20 px-1 py-0.5 text-[10px] font-mono bg-bg-input border border-border-glass rounded text-text-primary" placeholder="—" />
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <span className="text-text-tertiary">TP:</span>
                                    <input type="number" step="0.00001" value={sltpEdit.tp} onChange={(e) => setSltpEdit({ ...sltpEdit, tp: e.target.value })} className="w-20 px-1 py-0.5 text-[10px] font-mono bg-bg-input border border-border-glass rounded text-text-primary" placeholder="—" />
                                  </div>
                                  <button type="button" onClick={() => void saveSltpEdit()} disabled={sltpSaving} className="p-1 rounded bg-buy/15 text-buy hover:bg-buy/25 disabled:opacity-50"><Check className="w-3.5 h-3.5" /></button>
                                  <button type="button" onClick={() => setSltpEdit(null)} className="p-1 rounded bg-sell/15 text-sell hover:bg-sell/25"><X className="w-3.5 h-3.5" /></button>
                                </div>
                              ) : (
                                <button type="button" onClick={() => setSltpEdit({ positionId: pos.id, sl: pos.stop_loss != null ? pos.stop_loss.toFixed(d) : '', tp: pos.take_profit != null ? pos.take_profit.toFixed(d) : '' })} className="text-text-tertiary active:text-text-secondary">
                                  SL: {pos.stop_loss != null ? pos.stop_loss.toFixed(d) : '—'} · TP: {pos.take_profit != null ? pos.take_profit.toFixed(d) : '—'}
                                  <Pencil className="w-2.5 h-2.5 inline ml-1 opacity-60" />
                                </button>
                              )}
                            </div>
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => { setShareScope(null); setSharePosition(pos); }}
                                className="p-1.5 rounded-lg text-text-tertiary active:text-text-primary"
                                aria-label="Share trade"
                              >
                                <Share2 className="w-4 h-4" />
                              </button>
                              {pos.trade_type === 'copy_trade' ? (
                                <span className="px-2 py-1.5 rounded-lg text-[10px] font-bold uppercase bg-info/15 text-info border border-info/30" title="Copy trade — only the Trade Master can close it">
                                  COPY
                                </span>
                              ) : (
                                <button type="button" onClick={() => setCloseModal({ id: pos.id, symbol: pos.symbol, side: pos.side, lots: pos.lots, closeLots: String(pos.lots), selectedPct: 100 })} className="px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase bg-sell/15 text-sell border border-sell/30 active:bg-sell/25">
                                  Close
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
                {/* Desktop table layout — block + full width so table aligns left, not centered in flex */}
                <div className="hidden md:block w-full min-w-0 flex-1 overflow-x-auto">
                  <table className="w-full min-w-[940px] border-collapse">
                    <thead>
                      <tr className={theadRowClass}>
                        <th className={th}>Account</th>
                        <th className={th}>Symbol</th>
                        <th className={th}>Type</th>
                        <th className={th}>Side</th>
                        <th className={thNum}>Qty</th>
                        <th className={thNum}>Open</th>
                        <th className={thNum}>Comm.</th>
                        <th className={thNum}>Swap</th>
                        <th className={thNum}>Current</th>
                        <th className={thNum}>P&amp;L</th>
                        <th className={th}>SL / TP</th>
                        <th className={clsx(th, 'text-right pr-3')}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {positions.map((pos) => {
                        const d = getDigits(pos.symbol);
                        const charges = pos.commission || 0;
                        const swap = pos.swap || 0;
                        const gross = grossPnl(pos);
                        return (
                          <tr key={pos.id} className={tbodyRowClass}>
                            <td className={td}>{accountLabel(pos.account_id)}</td>
                            <td className={clsx(td, 'font-bold')}>
                              <span className="inline-flex items-center gap-1.5">
                                {pos.symbol}
                                {aiPositionIds.has(pos.id) && <AiBadge />}
                              </span>
                            </td>
                            <td className={td}>
                              <span className={clsx('text-[10px] px-1.5 py-0.5 rounded-sm font-medium', tradeTypeChip(pos.trade_type, aiPositionIds.has(pos.id)).className)}>
                                {tradeTypeChip(pos.trade_type, aiPositionIds.has(pos.id)).label}
                              </span>
                            </td>
                            <td className={td}>
                              <span
                                className={clsx(
                                  'inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide',
                                  pos.side === 'buy' ? 'bg-buy/12 text-buy' : 'bg-sell/12 text-sell',
                                )}
                              >
                                {pos.side}
                              </span>
                            </td>
                            <td className={tdNum}>{pos.lots}</td>
                            <td className={clsx(tdNum, 'font-mono')}>{pos.open_price.toFixed(d)}</td>
                            <td className={clsx(tdNum, 'font-mono text-text-secondary')} title="Commission charged by the broker on this position">
                              {charges > 0 ? `-$${charges.toFixed(2)}` : '—'}
                            </td>
                            <td className={clsx(tdNum, 'font-mono text-text-secondary')} title="Overnight swap accrued on this position">
                              {swap !== 0 ? `${swap >= 0 ? '+' : '-'}$${Math.abs(swap).toFixed(2)}` : '—'}
                            </td>
                            <td className={clsx(tdNum, 'font-mono')}>
                              <AnimatedPrice value={pos.current_price} digits={d} />
                            </td>
                            <td className={clsx(tdNum, 'font-mono font-bold tabular-nums')} style={{ color: gross >= 0 ? '#2962FF' : '#FF2440' }} title="Gross P&L (price only) — commission and swap are shown separately">
                              {gross >= 0 ? '+' : ''}${gross.toFixed(2)}
                            </td>
                            <td className={clsx(td, 'text-[10px]')}>
                              {sltpEdit && sltpEdit.positionId === pos.id ? (
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-1">
                                    <span className="text-text-tertiary w-5">SL:</span>
                                    <input
                                      type="number"
                                      step="0.00001"
                                      value={sltpEdit.sl}
                                      onChange={(e) => setSltpEdit({ ...sltpEdit, sl: e.target.value })}
                                      className="w-20 px-1 py-0.5 text-[10px] font-mono bg-bg-input border border-border-glass rounded text-text-primary"
                                      placeholder="—"
                                    />
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <span className="text-text-tertiary w-5">TP:</span>
                                    <input
                                      type="number"
                                      step="0.00001"
                                      value={sltpEdit.tp}
                                      onChange={(e) => setSltpEdit({ ...sltpEdit, tp: e.target.value })}
                                      className="w-20 px-1 py-0.5 text-[10px] font-mono bg-bg-input border border-border-glass rounded text-text-primary"
                                      placeholder="—"
                                    />
                                  </div>
                                  <div className="flex gap-1 mt-0.5">
                                    <button
                                      type="button"
                                      onClick={() => void saveSltpEdit()}
                                      disabled={sltpSaving}
                                      className="p-0.5 rounded bg-buy/15 text-buy hover:bg-buy/25 disabled:opacity-50"
                                      title="Save"
                                    >
                                      <Check className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setSltpEdit(null)}
                                      className="p-0.5 rounded bg-sell/15 text-sell hover:bg-sell/25"
                                      title="Cancel"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex flex-wrap gap-1.5 items-center">
                                  {pos.stop_loss != null ? (
                                    <button
                                      type="button"
                                      onClick={() => setSltpEdit({
                                        positionId: pos.id,
                                        sl: pos.stop_loss != null ? pos.stop_loss.toFixed(d) : '',
                                        tp: pos.take_profit != null ? pos.take_profit.toFixed(d) : '',
                                      })}
                                      className="text-left group inline-flex items-center gap-1 cursor-pointer"
                                      title="Click to edit Stop Loss"
                                    >
                                      <span className="text-[#ef5350]">SL: {pos.stop_loss.toFixed(d)}</span>
                                      <Pencil className="w-2.5 h-2.5 opacity-0 group-hover:opacity-60 text-text-tertiary transition-opacity" />
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setSltpEdit({
                                        positionId: pos.id,
                                        sl: '',
                                        tp: pos.take_profit != null ? pos.take_profit.toFixed(d) : '',
                                      })}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border border-[#ef5350]/30 text-[#ef5350] bg-[#ef5350]/5 hover:bg-[#ef5350]/15 transition-colors"
                                      title="Add Stop Loss"
                                    >
                                      <Plus className="w-2.5 h-2.5" /> SL
                                    </button>
                                  )}
                                  {pos.take_profit != null ? (
                                    <button
                                      type="button"
                                      onClick={() => setSltpEdit({
                                        positionId: pos.id,
                                        sl: pos.stop_loss != null ? pos.stop_loss.toFixed(d) : '',
                                        tp: pos.take_profit != null ? pos.take_profit.toFixed(d) : '',
                                      })}
                                      className="text-left group inline-flex items-center gap-1 cursor-pointer"
                                      title="Click to edit Take Profit"
                                    >
                                      <span className="text-[#6366F1]">TP: {pos.take_profit.toFixed(d)}</span>
                                      <Pencil className="w-2.5 h-2.5 opacity-0 group-hover:opacity-60 text-text-tertiary transition-opacity" />
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setSltpEdit({
                                        positionId: pos.id,
                                        sl: pos.stop_loss != null ? pos.stop_loss.toFixed(d) : '',
                                        tp: '',
                                      })}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border border-[#6366F1]/30 text-[#6366F1] bg-[#6366F1]/5 hover:bg-[#6366F1]/15 transition-colors"
                                      title="Add Take Profit"
                                    >
                                      <Plus className="w-2.5 h-2.5" /> TP
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className={clsx(td, 'text-right pr-2')}>
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => { setShareScope(null); setSharePosition(pos); }}
                                  title="Share trade"
                                  className="p-1 rounded-md text-text-tertiary hover:bg-bg-hover hover:text-text-primary transition-fast"
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                </button>
                                {pos.trade_type === 'copy_trade' ? (
                                  <span
                                    className="px-2 py-1 rounded-md text-[9px] font-bold uppercase bg-info/15 text-info border border-info/30"
                                    title="Copy trade — only the Trade Master can close it"
                                  >
                                    COPY
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCloseModal({
                                        id: pos.id,
                                        symbol: pos.symbol,
                                        side: pos.side,
                                        lots: pos.lots,
                                        closeLots: String(pos.lots),
                                        selectedPct: 100,
                                      })
                                    }
                                    className="px-2.5 py-1 rounded-md text-[10px] font-bold uppercase bg-sell/15 text-sell border border-sell/30 hover:bg-sell/25"
                                  >
                                    Close
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {positions.length === 0 && (
                        <tr>
                          <td colSpan={12} className="px-4 py-12 text-center text-sm text-text-tertiary">
                            No open positions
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
