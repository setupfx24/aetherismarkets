// Shared admin-trades types, constants and pure helpers. Pure module.

export interface Position {
  id: string;
  account_id: string;
  instrument_symbol: string;
  side: string;
  status: string;
  lots: number;
  open_price: number;
  close_price?: number;
  stop_loss?: number;
  take_profit?: number;
  swap: number;
  commission: number;
  profit: number;
  /** Instrument contract_size from DB (units per 1 lot). When present
   *  this is the authoritative multiplier for live-P&L calculations;
   *  the per-symbol hardcoded fallbacks below are only used when this
   *  field is missing (legacy data / API rollback). */
  contract_size?: number;
  /** Instrument pip_size + digits from DB — used to show the spread in points
   *  and the price at the right precision, matching the trader terminal. */
  pip_size?: number;
  digits?: number;
  /** Temporary per-trade spread override (points). Null = none (config spread). */
  spread_override?: number | null;
  spread_override_type?: string | null;
  comment?: string;
  is_admin_modified: boolean;
  created_at: string;
  user_email?: string;
  user_id?: string;
  account_number?: string;
  book_type?: string;
  is_demo?: boolean;
  is_lp_forwarded?: boolean;
}

export interface PendingOrder {
  id: string;
  account_id: string;
  instrument_symbol: string;
  order_type: string;
  side: string;
  status: string;
  lots: number;
  price?: number;
  stop_loss?: number;
  take_profit?: number;
  filled_price?: number;
  commission: number;
  swap: number;
  comment?: string;
  is_admin_created: boolean;
  created_at: string;
  user_email?: string;
  account_number?: string;
}

export interface ClosedTrade {
  id: string;
  account_id?: string;
  user_email: string;
  account_number: string;
  instrument_symbol: string;
  side: string;
  lots: number;
  open_price: number;
  close_price: number;
  /** SL / TP that were configured on the underlying Position when it
   * closed. Null when no limit was set. Backed by the join in
   * admin_trade_service.list_trade_history. */
  stop_loss?: number | null;
  take_profit?: number | null;
  /** Commission and swap booked against the position at close. Both
   * already deducted from `profit`. Surfaced separately on the detail
   * modal so support can answer "why is the net different from price
   * × lots × contract?". */
  commission?: number;
  swap?: number;
  profit: number;
  close_reason: string;
  is_ai?: boolean;
  opened_at?: string | null;
  closed_at: string;
}

export type TabId = 'open' | 'pending' | 'history';
export type ModalType = 'modify' | 'close' | 'create' | null;

export const TABS: { id: TabId; label: string }[] = [
  { id: 'open', label: 'Open Positions' },
  { id: 'pending', label: 'Pending Orders' },
  { id: 'history', label: 'Trade History' },
];

export function formatMoney(n: number | undefined | null) {
  if (n == null) return '0.00';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatDate(d: string | undefined | null) {
  if (!d) return '—';
  try { return new Date(d).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return d; }
}

export type Tick = { bid: number; ask: number };
