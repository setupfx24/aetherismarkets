// Shared wallet types, pure helpers and constants extracted from page.tsx.
// Pure module — no React / icon / store dependencies.

export interface AccountItem {
  id: string;
  account_number?: string;
  currency?: string;
  is_demo?: boolean;
  is_active?: boolean;
  is_wallet_account?: boolean;
  balance?: number;
  account_group?: {
    id?: string;
    name?: string;
    minimum_deposit?: number;
  } | null;
}

export interface LiveAccountRow {
  id: string;
  account_number: string;
  balance: number;
  credit?: number;
  margin_used?: number;
  currency?: string;
  free_margin?: number;
  is_wallet_account?: boolean;
  account_group?: {
    id?: string;
    name?: string;
    minimum_deposit?: number;
  } | null;
}

export interface WalletData {
  balance: number;
  currency: string;
  main_wallet_balance: number;
  bonus_balance: number;
  total_deposited: number;
  total_withdrawn: number;
  pending_withdrawals: number;
  total_live_balance?: number;
  /** When the user has migrated to the wallet-bound model, the
   *  primary spendable balance lives on this trading account instead
   *  of main_wallet_balance. */
  wallet_account?: {
    id: string;
    account_number: string;
    balance: number;
  } | null;
}

export interface WalletSummaryResponse {
  balance?: number;
  credit?: number;
  equity?: number;
  main_wallet_balance?: number;
  total_deposited?: number;
  total_withdrawn?: number;
  total_live_balance?: number;
  live_accounts?: LiveAccountRow[];
}

export interface WalletListItem {
  id: string;
  created_at: string | null;
  type: string;
  method: string;
  amount: number;
  status: string;
  currency: string;
  // Populated by the backend for `local_banking` deposits once the admin
  // attaches a payment URL. Null while the request is still waiting for
  // admin review. When admin used the Razorpay-auto path this looks like
  // "razorpay:<order_id>" and the UI opens a Razorpay popup instead of an
  // external URL.
  payment_link?: string | null;
  // transaction_id holds the Razorpay order_id for auto-approved LB
  // deposits — the trader needs it to launch the Razorpay Checkout popup.
  transaction_id?: string | null;
}

/** Raw DB method code → friendly label. Covers both manual (bank / UPI /
 *  QR) and crypto (BTC / ETH / USDT / NOWPayments / OxaPay / wallet)
 *  channels so the history row reads clearly. */
export function prettyMethod(method?: string): string {
  const m = (method || '').toLowerCase();
  switch (m) {
    case 'bank_transfer':
    case 'bank':
    case 'card':
      return 'Bank Transfer';
    case 'upi':
      return 'UPI';
    case 'qr':
      return 'QR Code';
    case 'manual':
      return 'Manual';
    case 'crypto_btc':
      return 'Crypto (BTC)';
    case 'crypto_eth':
      return 'Crypto (ETH)';
    case 'crypto_usdt':
      return 'Crypto (USDT)';
    case 'metamask':
      return 'Crypto (Wallet)';
    case 'razorpay':
      return 'Card / UPI';
    case 'nowpayments':
    case 'oxapay':
    case 'crypto':
      return 'Crypto';
    default:
      return m ? m.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—';
  }
}

export function fmtHistoryDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export const DEMO_FUNDING_MSG =
  'Demo accounts cannot deposit, withdraw, or transfer funds. Open a live account to use wallet funding.';

// Networks the on-chain USDT payout supports (admin signs the transfer
// manually). Must mirror `ALLOWED_NETWORKS` in onchain_withdraw_service.py.
export const WITHDRAW_NETWORK_OPTIONS = [
  {
    network: 'tron' as const,
    label: 'USDT TRC20',
    sub: 'Tron network',
    addressHint: 'Address starts with T (e.g. TXYZ…)',
    addressRegex: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
  },
  {
    network: 'bsc' as const,
    label: 'USDT BEP20',
    sub: 'BNB Smart Chain',
    addressHint: 'EVM address — 0x followed by 40 hex characters',
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
  },
  {
    network: 'eth' as const,
    label: 'USDT ERC20',
    sub: 'Ethereum',
    addressHint: 'EVM address — 0x followed by 40 hex characters',
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
  },
];

// 'crypto' = automated provider flow (Razorpay Checkout for deposits;
// on-chain USDT payout details for withdrawals). 'manual' = legacy bank/UPI
// manual path. (The deposit chip is labelled "Card / UPI" since Razorpay
// covers cards, UPI and netbanking.)
export type FundingChannel = 'crypto' | 'manual';

export interface ManualBankDetailsResponse {
  bank_name?: string;
  account_holder?: string;
  account_number?: string;
  ifsc_code?: string;
  upi_id?: string;
  qr_code_url?: string;
  /** Optional crypto wallet address admin attached on the same Banks row.
   *  Trader renders it as a copyable address + auto-generated QR. */
  wallet_address?: string;
}

export type FundsTab = 'deposit' | 'withdrawal' | 'transfer' | 'history';

/** Synthetic id used inside the transfer source/destination pickers to
 *  represent the user's main wallet bucket (which is not an account row). */
export const MAIN_WALLET_OPTION_ID = '__MAIN_WALLET__';
