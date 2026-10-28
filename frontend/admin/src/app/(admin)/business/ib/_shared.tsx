// Shared admin-IB types and helpers.

export interface IBApplication {
  id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  status: string;
  created_at: string;
  application_data?: any;
}

export interface IBAgent {
  id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  referral_code: string;
  referral_count: number;
  total_earned: number;
  pending_payout: number;
  level: number;
  is_active: boolean;
  commission_plan_id?: string;
  custom_commission_per_lot?: number;
  custom_commission_per_trade?: number;
  created_at: string;
}

export interface CommissionPlan {
  id: string;
  name: string;
  is_default: boolean;
  commission_per_lot: number;
  commission_per_trade: number;
  spread_share_pct: number;
  cpa_per_deposit: number;
  mlm_levels: number;
  mlm_distribution: number[];
}

export interface IBTreeNode {
  id: string;
  user_id: string;
  name: string;
  email: string;
  referral_code: string;
  level: number;
  total_earned: number;
  referral_count: number;
  children: IBTreeNode[];
}

export interface ReferralUser {
  user_id: string;
  name: string;
  email: string;
  trades: number;
  commission_generated: number;
  joined_at: string | null;
}

export interface UnassignedUser {
  user_id: string;
  name: string;
  email: string;
  created_at: string | null;
}

export type Tab = 'applications' | 'active' | 'payouts' | 'tree';

/** An IB with commission accrued and waiting for an admin to release it.
 *  Commissions no longer credit themselves — the engine accrues them as
 *  pending and this screen is the only place the money actually moves. */
export type PendingPayout = {
  ib_id: string;
  user_email: string;
  user_name: string;
  referral_code: string;
  pending_payout: number;
  pending_count: number;
  total_earned: number;
};

export function formatMoney(n: number) {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

