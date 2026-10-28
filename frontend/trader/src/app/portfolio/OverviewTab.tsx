'use client';

import type { Dispatch, SetStateAction } from 'react';
import { clsx } from 'clsx';
import { Button } from '@/components/ui/Button';
import { getDigits } from '@/lib/utils';
import { FileDown } from 'lucide-react';
import { PortfolioSummary, Trade, fmt, tradeExitLabel } from './_shared';

interface OverviewTabProps {
  holdings: PortfolioSummary['holdings'];
}

export function OverviewTab(p: OverviewTabProps) {
  const {
    holdings,
  } = p;
  return (

          <div className="rounded-2xl border border-border-primary bg-bg-card overflow-hidden">

            {/* Mobile card layout */}
            <div className="md:hidden p-2 space-y-2">
              {holdings.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-text-tertiary">No open positions</div>
              ) : (
                holdings.map((h, i) => (
                  <div key={i} className="rounded-xl border border-border-glass/50 bg-bg-secondary/30 p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-text-primary">{h.symbol}</span>
                        <span className={clsx('text-[10px] font-bold uppercase', h.side?.toLowerCase() === 'buy' ? 'text-buy' : 'text-sell')}>{h.side}</span>
                      </div>
                      <div className="text-right">
                        <span className={clsx('text-sm font-mono font-semibold tabular-nums', h.pnl >= 0 ? 'text-buy' : 'text-sell')}>
                          {h.pnl >= 0 ? '+' : ''}{fmt(h.pnl)}
                        </span>
                        {h.pnl_pct !== undefined && (
                          <span className={clsx('text-[10px] ml-1', h.pnl_pct >= 0 ? 'text-buy' : 'text-sell')}>
                            ({h.pnl_pct >= 0 ? '+' : ''}{h.pnl_pct.toFixed(2)}%)
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-x-3 text-[11px]">
                      <div><span className="text-text-tertiary">Lots</span> <span className="text-text-primary font-mono">{h.lots}</span></div>
                      <div><span className="text-text-tertiary">Entry</span> <span className="text-text-secondary font-mono">{h.entry_price}</span></div>
                      <div><span className="text-text-tertiary">Now</span> <span className="text-text-primary font-mono">{h.current_price}</span></div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Desktop table layout */}
            <div className="hidden md:block overflow-x-auto">

              <table className="w-full text-sm">

                <thead>

                  <tr className="border-b border-border-glass">

                    <th className="px-4 py-3 text-left text-xs text-text-tertiary font-medium">Symbol</th>

                    <th className="px-4 py-3 text-left text-xs text-text-tertiary font-medium">Side</th>

                    <th className="px-4 py-3 text-right text-xs text-text-tertiary font-medium">Lots</th>

                    <th className="px-4 py-3 text-right text-xs text-text-tertiary font-medium">Entry</th>

                    <th className="px-4 py-3 text-right text-xs text-text-tertiary font-medium">Current</th>

                    <th className="px-4 py-3 text-right text-xs text-text-tertiary font-medium">P&L</th>

                  </tr>

                </thead>

                <tbody>

                  {holdings.length === 0 ? (

                    <tr>

                      <td colSpan={6} className="px-4 py-8 text-center text-sm text-text-tertiary">

                        No open positions

                      </td>

                    </tr>

                  ) : (

                    holdings.map((h, i) => (

                      <tr key={i} className="border-b border-border-glass/50 hover:bg-bg-hover/30 transition-all">

                        <td className="px-4 py-3 text-text-primary text-xs font-semibold">{h.symbol}</td>

                        <td className="px-4 py-3">

                          <span className={clsx('text-xs font-medium', h.side?.toLowerCase() === 'buy' ? 'text-buy' : 'text-sell')}>

                            {h.side}

                          </span>

                        </td>

                        <td className="px-4 py-3 text-right text-text-secondary text-xs font-mono">{h.lots}</td>

                        <td className="px-4 py-3 text-right text-text-secondary text-xs font-mono">{h.entry_price}</td>

                        <td className="px-4 py-3 text-right text-text-primary text-xs font-mono">{h.current_price}</td>

                        <td className="px-4 py-3 text-right">

                          <span className={clsx('text-xs font-mono font-semibold tabular-nums', h.pnl >= 0 ? 'text-buy' : 'text-sell')}>

                            {h.pnl >= 0 ? '+' : ''}{fmt(h.pnl)}

                          </span>

                          {h.pnl_pct !== undefined && (

                            <span className={clsx('text-[10px] ml-1', h.pnl_pct >= 0 ? 'text-buy' : 'text-sell')}>

                              ({h.pnl_pct >= 0 ? '+' : ''}{h.pnl_pct.toFixed(2)}%)

                            </span>

                          )}

                        </td>

                      </tr>

                    ))

                  )}

                </tbody>

              </table>

            </div>

          </div>

  );
}
