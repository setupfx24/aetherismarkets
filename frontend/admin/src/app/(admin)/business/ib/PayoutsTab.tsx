'use client';

import type { Dispatch, SetStateAction } from 'react';
import { useRouter } from 'next/navigation';
import { adminApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import toast from 'react-hot-toast';
import {
  Loader2, CheckCircle, XCircle, Users, Edit, GitBranch, ArrowRightLeft, UserX,
} from 'lucide-react';
import {
  IBApplication, IBAgent, PendingPayout, IBTreeNode, ReferralUser, UnassignedUser,
  formatMoney,
} from './_shared';
import { IBTreeNodeRow } from './_components';

interface PayoutsTabProps {
  fetchData: () => void | Promise<void>;
  payoutBusy: string | null;
  payouts: PendingPayout[];
  setPayoutBusy: Dispatch<SetStateAction<string | null>>;
  setRejectPayoutModal: Dispatch<SetStateAction<PendingPayout | null>>;
  setRejectPayoutReason: Dispatch<SetStateAction<string>>;
}

export function PayoutsTab(p: PayoutsTabProps) {
  const {
    fetchData,
    payoutBusy,
    payouts,
    setPayoutBusy,
    setRejectPayoutModal,
    setRejectPayoutReason,
  } = p;
  return (
              /* ── Payouts Tab ─────────────────────────────────────────────
                 IB commission accrues as PENDING and credits nothing on its
                 own. This screen is the only place it becomes money. */
              payouts.length === 0 ? (
                <div className="text-center text-xs text-text-tertiary py-12">Nothing awaiting payout</div>
              ) : (
                <div className="border border-border-primary rounded-md overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[860px]">
                      <thead>
                        <tr className="border-b border-border-primary bg-bg-tertiary/40">
                          {['IB', 'Referral Code', 'Commissions', 'Pending', 'Already Paid', 'Actions'].map((col) => (
                            <th key={col} className={cn('text-left px-4 py-2.5 text-xxs font-medium text-text-tertiary uppercase tracking-wide', ['Pending', 'Already Paid'].includes(col) && 'text-right', col === 'Actions' && 'text-right')}>
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {payouts.map((p) => (
                          <tr key={p.ib_id} className="border-b border-border-primary/50 hover:bg-bg-hover transition-fast">
                            <td className="px-4 py-2.5">
                              <div className="text-xs text-text-primary font-medium">{p.user_name || '—'}</div>
                              <div className="text-xxs text-text-tertiary">{p.user_email}</div>
                            </td>
                            <td className="px-4 py-2.5 text-xs font-mono text-text-secondary">{p.referral_code}</td>
                            <td className="px-4 py-2.5 text-xs text-text-secondary">{p.pending_count}</td>
                            <td className="px-4 py-2.5 text-right text-xs font-semibold tabular-nums text-warning">${formatMoney(p.pending_payout)}</td>
                            <td className="px-4 py-2.5 text-right text-xs tabular-nums text-text-tertiary">${formatMoney(p.total_earned)}</td>
                            <td className="px-4 py-2.5">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  disabled={payoutBusy === p.ib_id}
                                  onClick={async () => {
                                    setPayoutBusy(p.ib_id);
                                    try {
                                      const r = await adminApi.post<{ amount: number; commissions_paid: number; account_number: string }>(`/business/ib/payouts/${p.ib_id}/approve`, {});
                                      toast.success(`Released $${formatMoney(r.amount)} to ${r.account_number}`);
                                      fetchData();
                                    } catch (e: any) {
                                      toast.error(e.message || 'Payout failed');
                                    } finally {
                                      setPayoutBusy(null);
                                    }
                                  }}
                                  className="px-2.5 py-1 rounded text-xxs font-semibold bg-success/15 text-success hover:bg-success/25 transition-fast disabled:opacity-50"
                                >
                                  {payoutBusy === p.ib_id ? 'Releasing…' : 'Release'}
                                </button>
                                <button
                                  disabled={payoutBusy === p.ib_id}
                                  onClick={() => { setRejectPayoutModal(p); setRejectPayoutReason(''); }}
                                  className="px-2.5 py-1 rounded text-xxs font-semibold bg-danger/15 text-danger hover:bg-danger/25 transition-fast disabled:opacity-50"
                                >
                                  Void
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )
  );
}
