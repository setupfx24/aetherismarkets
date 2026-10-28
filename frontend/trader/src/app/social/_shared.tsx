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

export type TabId = 'leaderboard' | 'my-copies' | 'become-provider' | 'my-dashboard' | 'trade-history';
export type SortBy = 'total_return_pct' | 'sharpe_ratio' | 'followers_count';

export interface Provider {
  id: string;
  user_id: string;
  provider_name: string;
  total_return_pct: number;
  max_drawdown_pct: number;
  sharpe_ratio: number;
  win_rate?: number;
  total_trades?: number;
  total_profit_usd?: number;
  followers_count: number;
  performance_fee_pct: number;
  min_investment: number;
  description: string;
  strategy_info: Record<string, string> | null;
  created_at: string;
  is_copying: boolean;
}

export interface ProviderDetail extends Provider {
  active_investors: number;
  total_trades: number;
  total_profit: number;
  win_rate: number;
  monthly_breakdown: { month: string; profit: number }[];
  is_copying: boolean;
}

export interface CopySubscription {
  id: string;
  master_id: string;
  provider_name: string;
  allocation_amount: number;
  total_profit: number;
  total_return_pct: number;
  copy_type: string;
  status: string;
  open_trades?: number;
  closed_trades?: number;
  total_trades?: number;
  created_at: string;
}

export interface CopyTradeRow {
  id: string;
  symbol: string;
  side: string;
  lots: number;
  open_price: number;
  close_price?: number;
  opened_at?: string | null;
  closed_at?: string | null;
  pnl?: number;
  your_share?: number;
  master_pnl?: number;
  close_reason?: string;
  status: string;
}

export interface CopyTradesResponse {
  allocation_id: string;
  copy_type: string;
  open_trades: CopyTradeRow[];
  closed_trades: CopyTradeRow[];
  open_count: number;
  closed_count: number;
  your_ratio_pct?: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  per_page: number;
  pages: number;
}

export const TABS: { id: TabId; label: string }[] = [
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'my-copies', label: 'My Subscriptions' },
  { id: 'become-provider', label: 'Become Trade Master' },
  { id: 'my-dashboard', label: 'My Dashboard' },
  { id: 'trade-history', label: 'Trade History' },
];

export const VALID_TAB_IDS = new Set<TabId>(TABS.map((t) => t.id));

export function tabFromQuery(param: string | null): TabId {
  if (param && VALID_TAB_IDS.has(param as TabId)) return param as TabId;
  return 'leaderboard';
}

export const SORT_OPTIONS: { value: SortBy; label: string }[] = [
  { value: 'total_return_pct', label: 'Return' },
];

export function Spinner() {
  return (
    <div className="flex items-center justify-center py-20">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-accent border-t-transparent" />
    </div>
  );
}


export function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-text-tertiary">
      <svg className="w-12 h-12 mb-3 opacity-40" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 11.625l2.25-2.25M12 11.625l-2.25 2.25" />
      </svg>
      <p className="text-sm">{message}</p>
    </div>
  );
}


export function ErrorBanner({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-sell/10 border border-sell/30 text-sell text-sm mb-4">
      <span>{message}</span>
      <button type="button" onClick={onRetry} className="shrink-0 px-3 py-1 rounded text-xs font-medium border border-sell/40 hover:bg-sell/20 transition-colors">
        Retry
      </button>
    </div>
  );
}

/* ─── Mini bar chart for monthly breakdown ─── */

export function MonthlyChart({ data }: { data: { month: string; profit: number }[] }) {
  if (!data.length) return null;
  const max = Math.max(...data.map((d) => Math.abs(d.profit)), 1);
  return (
    <div className="mt-4">
      <div className="text-xs text-text-tertiary mb-2">Monthly Breakdown</div>
      <div className="flex items-end gap-1 h-24">
        {data.map((d) => {
          const pct = (Math.abs(d.profit) / max) * 100;
          return (
            <div key={d.month} className="flex-1 flex flex-col items-center gap-1">
              <div
                className={clsx('w-full rounded-t', d.profit >= 0 ? 'bg-buy' : 'bg-sell')}
                style={{ height: `${Math.max(pct, 4)}%` }}
                title={`${d.month}: ${d.profit >= 0 ? '+' : ''}${d.profit.toFixed(2)}`}
              />
              <span className="text-[9px] text-text-tertiary truncate w-full text-center">{d.month.slice(-3)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── Provider Card (TraderCard pattern) ─── */

export function StrategyInfoCard({ info }: { info: Record<string, string> }) {
  if (!info || Object.keys(info).length === 0) return null;
  const fields = [
    { key: 'strategy_name', label: 'Strategy Name' },
    { key: 'market', label: 'Market' },
    { key: 'risk_profile', label: 'Risk Profile' },
    { key: 'max_drawdown', label: 'Max Drawdown' },
    { key: 'recommended_capital', label: 'Recommended Capital' },
    { key: 'avg_trades', label: 'Avg Trades / Month' },
    { key: 'expected_returns', label: 'Expected Returns' },
  ];
  const riskColor = (r: string) => {
    const v = (r || '').toLowerCase();
    if (v === 'low' || v === 'conservative') return 'text-success bg-success/15';
    if (v === 'moderate') return 'text-warning bg-warning/15';
    return 'text-sell bg-sell/15';
  };
  return (
    <div className="rounded-xl border border-accent/20 bg-accent/5 p-4 space-y-3">
      <div className="flex items-center gap-2">
        <div className="w-6 h-6 rounded-lg bg-accent/15 flex items-center justify-center">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent"><path d="M12 20V10"/><path d="M18 20V4"/><path d="M6 20v-4"/></svg>
        </div>
        <span className="text-xs font-semibold text-text-primary">{info.strategy_name || 'Strategy Details'}</span>
      </div>
      {info.description && <p className="text-xxs text-text-secondary leading-relaxed">{info.description}</p>}
      <div className="grid grid-cols-2 gap-2">
        {fields.filter(f => f.key !== 'strategy_name' && info[f.key]).map(f => (
          <div key={f.key} className="p-2 rounded-lg bg-bg-base/60 border border-border-glass">
            <p className="text-[10px] text-text-tertiary mb-0.5">{f.label}</p>
            {f.key === 'risk_profile' ? (
              <span className={clsx('inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold', riskColor(String(info[f.key] ?? '')))}>{info[f.key]}</span>
            ) : (
              <p className="text-xs font-medium text-text-primary">{info[f.key]}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}


export interface CopyHistoryRow {
  id: string;
  allocation_id: string;
  account_key: string;
  account_number: string;
  provider_name: string;
  copy_type: string;
  symbol: string;
  side: string;
  lots: number;
  open_price: number;
  close_price?: number | null;
  opened_at?: string | null;
  closed_at?: string | null;
  pnl: number;
  close_reason?: string | null;
  status: string;
}
export interface CopyHistoryAccount {
  account_key: string;
  account_number: string;
  master_name: string;
  copy_type: string;
}
export interface CopyHistoryResponse {
  items: CopyHistoryRow[];
  accounts: CopyHistoryAccount[];
  symbols: string[];
  open_count: number;
  closed_count: number;
  total: number;
  total_pnl: number;
}

export type MasterTxnFollower = { user_id: string; name: string; email: string };
export type MasterTxn = {
  id: string;
  created_at: string | null;
  type: string;
  amount: number;
  balance_after: number | null;
  description: string | null;
  follower: MasterTxnFollower | null;
  symbol: string | null;
  side: 'buy' | 'sell' | null;
  lots: number | null;
  gross_profit: number | null;
  performance_fee_pct: number | null;
  performance_fee_gross: number | null;
  admin_commission_pct: number | null;
  admin_fee: number | null;
  master_net: number | null;
};
export type MasterTxnResponse = {
  items: MasterTxn[];
  page: number;
  per_page: number;
  total: number;
  pages: number;
  summary: {
    total_commission: number;
    total_withdrawn: number;
    total_transferred: number;
    total_deposit: number;
  };
};

export const TXN_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'commission', label: 'Commission' },
  { id: 'withdrawal', label: 'Withdrawals' },
  { id: 'transfer', label: 'Transfers' },
  { id: 'deposit', label: 'Deposits' },
] as const;

