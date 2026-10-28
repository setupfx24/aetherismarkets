// Shared admin-users types, constants and helpers.

export interface User {
  id: string;
  name: string;
  email: string;
  /** Total: main wallet + sum of trading account balances */
  balance: number;
  /** Total: main wallet + sum of trading account equity */
  equity: number;
  main_wallet_balance?: number;
  trading_balance?: number;
  trading_equity?: number;
  group: string;
  kyc_status: string;
  status: string;
  /** Has the user hit any authenticated endpoint in the last 120s. */
  is_online?: boolean;
}

export interface UsersResponse {
  users: User[];
  total: number;
  page: number;
  pages: number;
}

export type SortKey = keyof Pick<User, 'id' | 'name' | 'email' | 'balance' | 'equity' | 'group' | 'kyc_status' | 'status'>;
export type SortDir = 'asc' | 'desc';
export type FundAction = 'add-fund' | 'deduct-fund' | 'give-credit' | 'take-credit';

// Sentinel select-value representing the user's main wallet for deduct-fund.
export const MAIN_WALLET_ID = '__main_wallet__';
export type ModalType = FundAction | 'ban' | 'unban' | 'kill-switch' | 'delete' | null;

export const FUND_LABELS: Record<FundAction, string> = {
  'add-fund': 'Add Fund',
  'deduct-fund': 'Deduct Fund',
  'give-credit': 'Give Credit',
  'take-credit': 'Take Credit',
};

export function formatMoney(n: number) {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function statusBadge(s: string) {
  switch (s?.toLowerCase()) {
    case 'active': return 'bg-success/15 text-success';
    case 'banned': case 'suspended': return 'bg-danger/15 text-danger';
    case 'pending': return 'bg-warning/15 text-warning';
    default: return 'bg-text-tertiary/15 text-text-tertiary';
  }
}

export function kycBadge(k: string) {
  switch (k?.toLowerCase()) {
    case 'verified': case 'approved': return 'bg-success/15 text-success';
    case 'pending': return 'bg-warning/15 text-warning';
    case 'rejected': return 'bg-danger/15 text-danger';
    default: return 'bg-text-tertiary/15 text-text-tertiary';
  }
}


export const COLUMNS: { key: SortKey; label: string; align?: 'right' }[] = [
  { key: 'id', label: 'ID' },
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'balance', label: 'Balance', align: 'right' },
  { key: 'equity', label: 'Equity', align: 'right' },
  { key: 'group', label: 'Group' },
  { key: 'kyc_status', label: 'KYC' },
  { key: 'status', label: 'Status' },
];

