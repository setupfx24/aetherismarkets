// Shared admin-deposits types, constants and helpers.
import { ArrowDownCircle, ArrowUpCircle, History } from 'lucide-react';

export type TabId = 'deposits' | 'withdrawals' | 'history';
export type StatusFilter = 'pending' | 'approved' | 'rejected' | 'all';

export interface Deposit {
  id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  amount: number;
  currency: string;
  method: string;
  transaction_id: string;
  screenshot_url: string;
  status: 'pending' | 'approved' | 'auto_approved' | 'rejected';
  created_at: string;
  note?: string;
  reason?: string;
  // Set by the admin once they review a local-banking request and
  // attach a payment URL for the user. NULL until they do.
  payment_link?: string | null;
}

export interface WithdrawalBankDetails {
  manual?: boolean;
  upi_id?: string | null;
  notes?: string | null;
  user_payout_qr_path?: string | null;
  oxapay_payout?: string;
  [key: string]: unknown;
}

export interface Withdrawal {
  id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  amount: number;
  currency: string;
  method: string;
  bank_name?: string;
  account_number?: string;
  ifsc_code?: string;
  bank_details?: WithdrawalBankDetails | null;
  crypto_address?: string | null;
  wallet_chain_snapshot?: string | null;
  crypto_tx_hash?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  created_at: string;
  approved_at?: string | null;
  completed_at?: string | null;
  note?: string;
  reason?: string;
}

export interface TransactionRecord {
  id: string;
  user_id: string;
  user_name?: string;
  user_email?: string;
  type: string;
  amount: number;
  balance_after?: number;
  description?: string;
  created_at: string;
}

export interface ActionModal {
  type: 'approve' | 'reject' | 'mark-paid';
  target: 'deposit' | 'withdrawal';
  id: string;
  userName: string;
  amount: number;
  /** Pre-filled context shown read-only on the mark-paid modal so the
   *  admin can copy the wallet address while pasting the tx hash. */
  cryptoAddress?: string | null;
  network?: string | null;
}

export const TABS: { id: TabId; label: string; icon: typeof ArrowDownCircle }[] = [
  { id: 'deposits', label: 'Deposits', icon: ArrowDownCircle },
  { id: 'withdrawals', label: 'Withdrawals', icon: ArrowUpCircle },
  { id: 'history', label: 'History', icon: History },
];

export const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];

export function statusBadge(status: string) {
  switch (status) {
    case 'approved':
    case 'auto_approved':
      return 'bg-success/15 text-success';
    case 'rejected':
      return 'bg-danger/15 text-danger';
    case 'pending':
      return 'bg-warning/15 text-warning';
    default:
      return 'bg-text-tertiary/15 text-text-tertiary';
  }
}

export function statusLabel(status: string) {
  if (status === 'auto_approved') return 'Auto Approved';
  return status;
}

export function formatMoney(n: number) {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatDate(d: string) {
  return new Date(d).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function openAdminBinaryFile(path: string, token: string | null) {
  const res = await fetch(path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error('Failed to load file');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Inline image that loads via auth header, shows thumbnail + click to expand. */

export function withdrawalPayoutSummary(w: Withdrawal): string {
  const bd = w.bank_details;
  if (!bd || typeof bd !== 'object') return '—';
  if (bd.oxapay_payout && typeof bd.oxapay_payout === 'string') return bd.oxapay_payout;
  if (bd.manual) {
    const parts: string[] = [];
    if (bd.upi_id) parts.push(`UPI: ${bd.upi_id}`);
    if (bd.notes) parts.push(String(bd.notes));
    if (bd.user_payout_qr_path) parts.push('QR attached');
    return parts.length ? parts.join(' · ') : 'Manual';
  }
  try {
    return JSON.stringify(bd);
  } catch {
    return '—';
  }
}

export const PAGE_SIZE = 20;
