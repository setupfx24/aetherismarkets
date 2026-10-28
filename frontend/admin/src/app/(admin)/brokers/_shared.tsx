// Shared admin-brokers types, constants and helpers.

export interface Broker {
  id: string;
  email: string;
  first_name: string;
  last_name: string | null;
  status: string;
  partner_code: string;
  permissions: Record<string, string>;
  brand_name: string | null;
  logo_url: string | null;
  custom_domain: string | null;
  app_subdomain: string | null;
  custom_domain_status: string | null;
  rental_plan: string | null;
  rental_amount: string;
  rental_currency: string;
  rental_period: string;
  rental_next_due: string | null;
  rental_notes: string | null;
  is_suspended: boolean;
  suspended_reason: string | null;
  is_sub_broker: boolean;
  user_count: number | null;
  created_at: string | null;
}

export interface SectionsInfo {
  sections: string[];
  levels: string[];
  max_grantable: Record<string, string>;
}

export const SECTION_LABELS: Record<string, string> = {
  users: 'Users',
  kyc: 'KYC',
  deposits: 'Deposits',
  withdrawals: 'Withdrawals',
  trades: 'Trades',
  transactions: 'Transactions',
  sub_brokers: 'Sub-brokers',
};

export const EMPTY_CREATE = {
  email: '', password: '', first_name: '', last_name: '', brand_name: '',
  rental_plan: '', rental_amount: '0', rental_currency: 'USD',
  rental_period: 'monthly', rental_next_due: '', rental_notes: '',
};

export function domainBadge(status: string | null) {
  switch (status) {
    case 'ready': return 'bg-success/15 text-success';
    case 'failed': return 'bg-danger/15 text-danger';
    case 'provisioning':
    case 'dns_verified': return 'bg-accent/15 text-accent';
    case 'pending_dns': return 'bg-warning/15 text-warning';
    default: return 'bg-text-tertiary/15 text-text-tertiary';
  }
}

