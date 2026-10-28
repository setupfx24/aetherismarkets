// Shared PAMM types. Pure module.

export interface MammPammAccount {
  id: string;
  manager_name: string;
  master_type: string;
  total_return_pct: number;
  max_drawdown_pct: number;
  performance_fee_pct: number;
  min_investment: number;
  active_investors: number;
  slots_available: number;
  aum: number;
  win_rate: number;
  total_trades: number;
  description: string;
}

export interface MyAllocation {
  id: string;
  master_id: string;
  manager_name: string;
  master_type: string;
  allocation_amount: number;
  current_value: number;
  realized_pnl: number;
  unrealized_pnl: number;
  total_pnl: number;
  pnl_pct: number;
  performance_fee_pct: number;
  joined_at: string;
  status: string;
}

export interface AllocationSummary {
  total_invested: number;
  total_current_value: number;
  total_pnl: number;
  overall_pnl_pct: number;
}

export interface MasterInvestor {
  id: string;
  user_name: string;
  user_email: string;
  account_number: string;
  allocated: number;
  pnl: number;
  pnl_pct: number;
  share_pct: number;
  copy_type: string;
  joined_at: string;
}

export interface MonthlyRow {
  month: string;
  profit: number;
  cumulative: number;
}

export interface MasterPerformance {
  id: string;
  status: string;
  master_type: string;
  total_aum: number;
  total_investors: number;
  fee_earnings: number;
  total_return_pct: number;
  max_drawdown_pct: number;
  sharpe_ratio: number;
  performance_fee_pct: number;
  management_fee_pct: number;
  admin_commission_pct: number;
  min_investment: number;
  max_investors: number;
  description: string | null;
  monthly_breakdown: MonthlyRow[];
}

export interface MyProvider {
  id: string;
  status: string;
  master_type: string;
  performance_fee_pct: number;
  management_fee_pct: number;
  min_investment: number;
  max_investors: number;
}

export interface TradingAccount {
  id: string;
  account_number: string;
  balance: number;
  is_demo: boolean;
  currency: string;
}

export type Tab = 'browse' | 'investments' | 'apply' | 'dashboard';
