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

interface BrowseTabProps {
  accounts: MammPammAccount[];
  browseError: string | null;
  browseLoading: boolean;
  fetchBrowse: () => void | Promise<void>;
  openInvest: (a: MammPammAccount) => void;
}

export function BrowseTab(p: BrowseTabProps) {
  const {
    accounts,
    browseError,
    browseLoading,
    fetchBrowse,
    openInvest,
  } = p;
  return (
          <>
            {browseLoading && (
              <div className="flex items-center justify-center py-20"><Spinner /></div>
            )}
            {!browseLoading && browseError && (
              <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm">
                <div className="flex items-center gap-2"><AlertCircle size={14} /> {browseError}</div>
                <button type="button" onClick={fetchBrowse} className="text-xs px-3 py-1 rounded-lg border border-red-500/30 hover:bg-red-500/10 transition-colors">Retry</button>
              </div>
            )}
            {!browseLoading && !browseError && accounts.length === 0 && (
              <div className="flex flex-col items-center justify-center py-24 text-center">
                <div className="w-16 h-16 rounded-2xl bg-bg-secondary border border-border-primary flex items-center justify-center mb-4">
                  <TrendingUp size={24} className="text-text-tertiary" />
                </div>
                <p className="text-text-primary font-medium">No managed accounts available</p>
                <p className="text-sm text-text-tertiary mt-1">PAMM managers will appear here once approved</p>
              </div>
            )}
            {!browseLoading && !browseError && accounts.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {accounts.map((a) => (
                  <div key={a.id} className="bg-card border border-border-primary rounded-xl p-5 flex flex-col hover:border-accent/30 shadow-[0_2px_12px_rgba(0,0,0,0.06)] transition-colors">
                    <div className="flex items-start justify-between gap-2 mb-4">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-text-primary truncate">{a.manager_name}</p>
                        <div className="mt-1"><TypeBadge type={a.master_type} /></div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openInvest(a)}
                        className="shrink-0 px-3 py-1.5 text-xs font-bold rounded-lg bg-[#E94E1B] hover:bg-[#C73E11] text-white transition-colors"
                      >
                        Invest
                      </button>
                    </div>
                    <div className="mb-4">
                      <p className="text-[10px] text-text-tertiary uppercase tracking-wide mb-0.5">Total ROI</p>
                      <p className={clsx('text-2xl font-bold font-mono tabular-nums', a.total_return_pct >= 0 ? 'text-[#E94E1B]' : 'text-red-400')}>
                        {a.total_return_pct >= 0 ? '+' : ''}{a.total_return_pct.toFixed(2)}%
                      </p>
                    </div>
                    {a.description && <p className="text-[11px] text-text-tertiary mb-4 line-clamp-2">{a.description}</p>}
                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-border-primary mt-auto">
                      <div>
                        <p className="text-[10px] text-text-tertiary">Drawdown</p>
                        <p className="text-xs font-semibold tabular-nums text-red-400">{a.max_drawdown_pct.toFixed(2)}%</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-text-tertiary">Investors</p>
                        <p className="text-xs font-semibold tabular-nums text-text-primary">{a.active_investors}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-text-tertiary">Slots</p>
                        <p className="text-xs font-semibold tabular-nums text-text-primary">{a.slots_available}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between mt-3 text-[10px] text-text-tertiary">
                      <span className="flex items-center gap-1"><TrendingUp size={10} /> Fee: {a.performance_fee_pct}%</span>
                      <span className="flex items-center gap-1"><DollarSign size={10} /> Min: ${a.min_investment.toLocaleString()}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
  );
}
