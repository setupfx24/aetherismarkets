'use client';

import type { Dispatch, SetStateAction } from 'react';
import { clsx } from 'clsx';
import { Button } from '@/components/ui/Button';
import { getDigits } from '@/lib/utils';
import { FileDown } from 'lucide-react';
import { PortfolioSummary, Trade, fmt, tradeExitLabel } from './_shared';

interface HistoryTabProps {
  handleDownloadTradeStatementPdf: () => void | Promise<void>;
  loading: boolean;
  page: number;
  pdfExporting: boolean;
  setPage: Dispatch<SetStateAction<number>>;
  totalPages: number;
  trades: Trade[];
}

export function HistoryTab(p: HistoryTabProps) {
  const {
    handleDownloadTradeStatementPdf,
    loading,
    page,
    pdfExporting,
    setPage,
    totalPages,
    trades,
  } = p;
  return (

          <>

            <div className="rounded-2xl border border-border-primary bg-bg-card overflow-hidden">

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 border-b border-border-glass">

                <div>

                  <h3 className="text-md font-semibold text-text-primary">Trade history</h3>

                  <p className="text-[10px] text-text-tertiary mt-0.5">

                    PDF includes all closed trades on file (paginated fetch, up to 10,000 rows).

                  </p>

                </div>

                <Button

                  type="button"

                  variant="outline"

                  size="sm"

                  loading={pdfExporting}

                  disabled={pdfExporting}

                  onClick={() => void handleDownloadTradeStatementPdf()}

                  className="shrink-0 inline-flex items-center gap-2"

                >

                  <FileDown className="w-4 h-4" aria-hidden />

                  Download PDF statement

                </Button>

              </div>

              {/* Mobile card layout */}
              <div className="md:hidden p-2 space-y-2">
                {trades.length === 0 ? (
                  <div className="px-4 py-8 text-center text-sm text-text-tertiary">No trade history</div>
                ) : (
                  trades.map((t) => {
                    const ex = tradeExitLabel(t.close_reason, t.exit_price ?? t.close_price, getDigits(t.symbol));
                    return (
                      <div key={t.id} className="rounded-xl border border-border-glass/50 bg-bg-secondary/30 p-3 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-text-primary">{t.symbol}</span>
                            <span className={clsx('text-[10px] font-bold uppercase', t.side?.toLowerCase() === 'buy' ? 'text-buy' : 'text-sell')}>{t.side}</span>
                            <span className={clsx('inline-flex text-[9px] font-semibold px-1.5 py-0.5 rounded-md border', ex.className)}>{ex.text}</span>
                          </div>
                          <span className={clsx('text-sm font-mono font-semibold tabular-nums', t.pnl >= 0 ? 'text-buy' : 'text-sell')}>
                            {t.pnl >= 0 ? '+' : ''}{fmt(t.pnl)}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-x-3 text-[11px]">
                          <div><span className="text-text-tertiary">Lots</span> <span className="text-text-primary font-mono">{t.lots}</span></div>
                          <div><span className="text-text-tertiary">Dur.</span> <span className="text-text-secondary">{t.duration ?? '—'}</span></div>
                          <div className="text-text-tertiary text-[10px]">{new Date(t.close_time || t.open_time).toLocaleDateString()}</div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Desktop table layout */}
              <div className="hidden md:block overflow-x-auto">

                <table className="w-full text-sm">

                  <thead>

                    <tr className="border-b border-border-glass">

                      <th className="px-4 py-3 text-left text-xs text-text-tertiary font-medium">Date</th>

                      <th className="px-4 py-3 text-left text-xs text-text-tertiary font-medium">Symbol</th>

                      <th className="px-4 py-3 text-left text-xs text-text-tertiary font-medium">Side</th>

                      <th className="px-4 py-3 text-right text-xs text-text-tertiary font-medium">Lots</th>

                      <th className="px-4 py-3 text-right text-xs text-text-tertiary font-medium">Duration</th>

                      <th className="px-4 py-3 text-left text-xs text-text-tertiary font-medium">Exit</th>

                      <th className="px-4 py-3 text-right text-xs text-text-tertiary font-medium">P&L</th>

                    </tr>

                  </thead>

                  <tbody>

                    {trades.length === 0 ? (

                      <tr>

                        <td colSpan={7} className="px-4 py-8 text-center text-sm text-text-tertiary">

                          No trade history

                        </td>

                      </tr>

                    ) : (

                      trades.map((t) => (

                        <tr key={t.id} className="border-b border-border-glass/50 hover:bg-bg-hover/30 transition-all">

                          <td className="px-4 py-3 text-text-secondary text-xs">

                            {new Date(t.close_time || t.open_time).toLocaleString()}

                          </td>

                          <td className="px-4 py-3 text-text-primary text-xs font-semibold">{t.symbol}</td>

                          <td className="px-4 py-3">

                            <span className={clsx('text-xs font-medium', t.side?.toLowerCase() === 'buy' ? 'text-buy' : 'text-sell')}>

                              {t.side}

                            </span>

                          </td>

                          <td className="px-4 py-3 text-right text-text-secondary text-xs font-mono">{t.lots}</td>

                          <td className="px-4 py-3 text-right text-text-tertiary text-xs">{t.duration ?? '—'}</td>

                          <td className="px-4 py-3">
                            {(() => {
                              const ex = tradeExitLabel(t.close_reason, t.exit_price ?? t.close_price, getDigits(t.symbol));
                              return (
                                <span className={clsx('inline-flex text-[10px] font-semibold px-2 py-0.5 rounded-md border', ex.className)}>
                                  {ex.text}
                                </span>
                              );
                            })()}
                          </td>

                          <td className="px-4 py-3 text-right">

                            <span className={clsx('text-xs font-mono font-semibold tabular-nums', t.pnl >= 0 ? 'text-buy' : 'text-sell')}>

                              {t.pnl >= 0 ? '+' : ''}{fmt(t.pnl)}

                            </span>

                          </td>

                        </tr>

                      ))

                    )}

                  </tbody>

                </table>

              </div>

            </div>

            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage(1)}>
                  « First
                </Button>
                <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  ← Prev
                </Button>
                {(() => {
                  const maxButtons = 7;
                  const half = Math.floor(maxButtons / 2);
                  let start = Math.max(1, page - half);
                  const end = Math.min(totalPages, start + maxButtons - 1);
                  start = Math.max(1, end - maxButtons + 1);
                  const nums: number[] = [];
                  for (let i = start; i <= end; i += 1) nums.push(i);
                  return nums.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setPage(n)}
                      className={clsx(
                        'min-w-[32px] h-8 px-2 rounded-md text-xs font-semibold transition-colors border',
                        n === page
                          ? 'bg-[#E94E1B] text-text-inverse border-[#E94E1B]'
                          : 'bg-bg-card text-text-secondary border-border-primary hover:bg-bg-hover',
                      )}
                    >
                      {n}
                    </button>
                  ));
                })()}
                <Button variant="ghost" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                  Next →
                </Button>
                <Button variant="ghost" size="sm" disabled={page >= totalPages} onClick={() => setPage(totalPages)}>
                  Last »
                </Button>
                <span className="ml-2 text-xs text-text-tertiary">
                  Page {page} of {totalPages}
                </span>
              </div>
            )}

          </>

  );
}
