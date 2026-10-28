'use client';

import type { Dispatch, SetStateAction } from 'react';
import { clsx } from 'clsx';
import { formatNumber as fmt } from '@/lib/formatters';
import {
  TrendingUp, Users, DollarSign, AlertCircle, BarChart2,
  Wallet, Clock, CheckCircle, Info,
} from 'lucide-react';
import {
  MammPammAccount, MyAllocation, AllocationSummary, MasterInvestor,
  MonthlyRow, MasterPerformance, MyProvider, TradingAccount, Tab,
} from './_shared';
import { TypeBadge, PnlText, Spinner, TradeRow } from './_components';

interface ApplyTabProps {
  applyDesc: string;
  applyFee: string;
  applyMaxInv: string;
  applyMgmtFee: string;
  applyMinInv: string;
  applyType: 'pamm';
  applying: boolean;
  liveAccounts: TradingAccount[];
  myProvider: MyProvider | null;
  performance: MasterPerformance | null;
  providerChecked: boolean;
  setActiveTab: Dispatch<SetStateAction<Tab>>;
  setApplyDesc: Dispatch<SetStateAction<string>>;
  setApplyFee: Dispatch<SetStateAction<string>>;
  setApplyMaxInv: Dispatch<SetStateAction<string>>;
  setApplyMgmtFee: Dispatch<SetStateAction<string>>;
  setApplyMinInv: Dispatch<SetStateAction<string>>;
  submitApply: () => void | Promise<void>;
}

export function ApplyTab(p: ApplyTabProps) {
  const {
    applyDesc,
    applyFee,
    applyMaxInv,
    applyMgmtFee,
    applyMinInv,
    applyType,
    applying,
    liveAccounts,
    myProvider,
    performance,
    providerChecked,
    setActiveTab,
    setApplyDesc,
    setApplyFee,
    setApplyMaxInv,
    setApplyMgmtFee,
    setApplyMinInv,
    submitApply,
  } = p;
  return (
          <>
            {!providerChecked ? (
              <div className="flex items-center justify-center py-20"><Spinner /></div>
            ) : myProvider ? (
              myProvider.status === 'pending' ? (
                <div className="flex flex-col items-center justify-center py-24 text-center">
                  <div className="w-16 h-16 rounded-2xl bg-[#E94E1B]/10 border border-[#E94E1B]/20 flex items-center justify-center mb-4">
                    <Clock size={24} className="text-[#E94E1B]" />
                  </div>
                  <p className="text-text-primary font-semibold text-lg">Application Under Review</p>
                  <p className="text-sm text-text-tertiary mt-2 max-w-sm">Your PAMM manager application has been submitted. Our team will review it shortly.</p>
                </div>
              ) : myProvider.status === 'approved' && ['pamm', 'mamm'].includes(myProvider.master_type) ? (
                <div className="flex flex-col items-center justify-center py-24 text-center">
                  <div className="w-16 h-16 rounded-2xl bg-[#E94E1B]/10 border border-[#E94E1B]/20 flex items-center justify-center mb-4">
                    <CheckCircle size={24} className="text-[#E94E1B]" />
                  </div>
                  <p className="text-text-primary font-semibold text-lg">You&apos;re an Approved Manager</p>
                  <p className="text-sm text-text-tertiary mt-2">View your investor stats and performance data</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('dashboard')}
                    className="mt-4 px-4 py-2 rounded-lg bg-[#E94E1B] text-white text-xs font-bold hover:bg-[#C73E11] transition-colors"
                  >
                    View Dashboard
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-24 text-center">
                  <div className="w-16 h-16 rounded-2xl bg-bg-secondary border border-border-primary flex items-center justify-center mb-4">
                    <Info size={24} className="text-text-tertiary" />
                  </div>
                  <p className="text-text-primary font-medium">Application {myProvider.status}</p>
                  <p className="text-sm text-text-tertiary mt-1">Contact support if you have questions</p>
                </div>
              )
            ) : (
              <div className="max-w-lg mx-auto bg-card border border-border-primary rounded-xl p-6 space-y-5 shadow-[0_2px_12px_rgba(0,0,0,0.06)]">
                <div>
                  <h2 className="text-base font-bold text-text-primary">Apply as PAMM Manager</h2>
                  <p className="text-xs text-text-tertiary mt-1">Submit your application for admin review</p>
                </div>

                <div className="space-y-4">
                  <div className="rounded-lg border border-border-primary bg-bg-secondary/50 px-3 py-2.5 text-xs text-text-secondary">
                    A new dedicated <span className="font-semibold text-text-primary">{applyType.toUpperCase()}</span> trading account will be created automatically with $0 balance when you submit.
                  </div>

                  <div>
                    <label className="block text-xs text-text-secondary mb-1.5">Manager Type</label>
                    <div className="py-2.5 rounded-lg border border-[#E94E1B]/40 bg-[#E94E1B]/10 text-[#E94E1B] text-sm font-semibold text-center">
                      PAMM
                    </div>
                    <p className="text-[10px] text-text-tertiary mt-1.5">
                      Pooled fund — proportional profit distribution per cycle
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-text-secondary mb-1.5">Performance Fee %</label>
                      <input
                        type="number" min="0" max="50" step="0.5"
                        value={applyFee}
                        onChange={(e) => setApplyFee(e.target.value)}
                        className="w-full bg-bg-secondary border border-border-primary rounded-lg px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:border-accent/50"
                      />
                      <p className="text-[10px] text-text-tertiary mt-1">0–50% of investor profit</p>
                    </div>
                    <div>
                      <label className="block text-xs text-text-secondary mb-1.5">Management Fee %</label>
                      <input
                        type="number" min="0" max="10" step="0.1"
                        value={applyMgmtFee}
                        onChange={(e) => setApplyMgmtFee(e.target.value)}
                        className="w-full bg-bg-secondary border border-border-primary rounded-lg px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:border-accent/50"
                      />
                      <p className="text-[10px] text-text-tertiary mt-1">0–10% per year, on invested capital</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-text-secondary mb-1.5">Min Investment ($)</label>
                      <input
                        type="number" min="1"
                        value={applyMinInv}
                        onChange={(e) => setApplyMinInv(e.target.value)}
                        className="w-full bg-bg-secondary border border-border-primary rounded-lg px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:border-accent/50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-text-secondary mb-1.5">Max Investors</label>
                      <input
                        type="number" min="1" max="1000"
                        value={applyMaxInv}
                        onChange={(e) => setApplyMaxInv(e.target.value)}
                        className="w-full bg-bg-secondary border border-border-primary rounded-lg px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:border-accent/50"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-text-secondary mb-1.5">Description (optional)</label>
                    <textarea
                      rows={3}
                      value={applyDesc}
                      onChange={(e) => setApplyDesc(e.target.value)}
                      placeholder="Describe your trading strategy..."
                      className="w-full bg-bg-secondary border border-border-primary rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-accent/50 resize-none"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={applying || liveAccounts.length === 0}
                    onClick={submitApply}
                    className="w-full py-3 rounded-lg bg-[#E94E1B] text-white font-bold text-sm hover:bg-[#C73E11] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    {applying ? 'Submitting…' : 'Submit Application'}
                  </button>
                </div>
              </div>
            )}
          </>
  );
}
