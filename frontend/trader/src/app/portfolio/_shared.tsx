// Shared portfolio types, helpers and constants.
import { closeReasonLabel } from '@/lib/closeReason';

export interface PortfolioSummary {

  total_balance: number;

  total_equity: number;

  total_unrealized_pnl: number;

  pnl_breakdown: {

    today: number;

    this_week: number;

    this_month: number;

    all_time: number;

  };

  holdings: Array<{

    symbol: string;

    side: string;

    lots: number;

    entry_price: number;

    current_price: number;

    pnl: number;

    pnl_pct: number;

  }>;

  open_positions_count: number;

}



export interface PerformanceData {

  equity_curve: Array<{ date: string; equity: number }>;

  stats: {

    total_return: number;

    max_drawdown: number;

    sharpe_ratio: number;

    win_rate: number;

    total_trades: number;

  };

  monthly_breakdown: Array<{ month: string; pnl: number }>;

  symbol_breakdown: Array<{ symbol: string; pnl: number; trades: number }>;

}



export interface Trade {

  id: string;

  symbol: string;

  side: string;

  lots: number;

  pnl: number;

  open_time: string;

  close_time: string;

  duration: string;

  entry_price: number;

  exit_price: number;

  close_reason?: string | null;

  /** API may send these (align with /portfolio/trades). */
  open_price?: number;

  close_price?: number;

  opened_at?: string;

  commission?: number;

  swap?: number;

}



export function fmt(n: number) {

  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n);

}

// Thin adapter over the shared mapping in lib/closeReason.ts. The local
// copy this replaces ended in a catch-all that reported every unrecognised
// reason — ai_strategy, algo_close, stop_out — as "Manual close".
export function tradeExitLabel(
  reason: string | null | undefined,
  triggerPrice?: number,
  digits: number = 5,
): { text: string; className: string } {
  const { label, className } = closeReasonLabel(reason, triggerPrice, digits);
  return { text: label, className };
}



// Portfolio always shows all-time stats. The mapping below is kept as a
// reference for whenever the per-period selector comes back; right now
// only the 'All' → 'all' entry is actually consulted.
export const TF_TO_PERIOD: Record<string, string> = {
  '1M': '1m', '3M': '3m', '6M': '6m', '1Y': '1y', 'All': 'all',
};

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseAccountId(raw: string | null): string | null {
  if (!raw) return null;
  return UUID_RE.test(raw) ? raw : null;
}

export interface AccountOption {
  id: string;
  account_number: string;
  is_demo: boolean;
}
