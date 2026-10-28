// Shared dashboard types, constants and the stat-tone palette.

export interface AccountRow {
  id: string;
  account_number: string;
  balance: number;
  credit?: number;
  equity: number;
  free_margin: number;
  margin_used?: number;
  leverage: number;
  is_demo: boolean;
  swap_free?: boolean;
  account_group_name?: string | null;
}

export interface Banner {
  id: string;
  title: string;
  image_url: string;
  link_url: string;
  position: string;
}

export interface PriceTick { symbol?: string; bid?: number; ask?: number; }

/** Real public quote from /api/market-quotes (Yahoo / Binance). */
export interface PublicQuote {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
  high: number | null;
  low: number | null;
  spark: number[];
  digits: number;
}

export interface MoverRow {
  symbol: string;
  name: string;
  price: number;
  pct: number;
  high: number | null;
  low: number | null;
  spark: number[];
  digits: number;
  /** 'feed' = platform price feed tick, 'public' = public market data. */
  source: 'feed' | 'public';
}

export const MOVER_META: Record<string, { name: string; digits: number }> = {
  XAUUSD: { name: 'Gold', digits: 2 },
  NAS100: { name: 'Nasdaq 100', digits: 2 },
  BTCUSD: { name: 'Bitcoin', digits: 0 },
  EURUSD: { name: 'EUR / USD', digits: 4 },
};
export interface BarRow { time: number; open: number; close: number; }

export interface PositionRow {
  id: string;
  account_id: string;
  symbol: string;
  side: string;
  lots: number;
  open_price: number;
  current_price: number | null;
  profit: number;
  status: string;
  created_at: string | null;
}

export const TOP_MOVER_SYMBOLS = ['XAUUSD', 'NAS100', 'BTCUSD', 'EURUSD'];

export const tradeUrl = (accountId: string) => {
  const host = process.env.NEXT_PUBLIC_TRADE_HOST;
  const path = `/trading/terminal?account=${encodeURIComponent(accountId)}&view=chart`;
  return host ? `https://${host}${path}` : path;
};


export type StatTone = 'brand' | 'up' | 'down' | 'neutral';
export const STAT_TONE: Record<StatTone, string> = {
  brand: 'bg-[linear-gradient(160deg,#FF9A64_0%,#F0561F_55%,#B93A12_100%)] shadow-[0_12px_24px_-10px_rgba(240,86,31,0.7)]',
  up: 'bg-[linear-gradient(160deg,#4ADE80_0%,#16A34A_55%,#15803D_100%)] shadow-[0_12px_24px_-10px_rgba(22,163,74,0.65)]',
  down: 'bg-[linear-gradient(160deg,#F87171_0%,#DC2626_55%,#B91C1C_100%)] shadow-[0_12px_24px_-10px_rgba(220,38,38,0.65)]',
  neutral: 'bg-[linear-gradient(160deg,#6B6B6B_0%,#2A2A2A_55%,#0F0F0F_100%)] shadow-[0_12px_24px_-10px_rgba(0,0,0,0.6)]',
};

/** Animated icon chip — springs in on mount, floats gently, tilts on hover. */
