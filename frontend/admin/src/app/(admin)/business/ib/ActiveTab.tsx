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

interface ActiveTabProps {
  agents: IBAgent[];
  router: ReturnType<typeof useRouter>;
  setCommissionPlan: Dispatch<SetStateAction<string>>;
  setCustomPerLot: Dispatch<SetStateAction<string>>;
  setEditCommissionModal: Dispatch<SetStateAction<IBAgent | null>>;
  setRejectAgentModal: Dispatch<SetStateAction<IBAgent | null>>;
}

export function ActiveTab(p: ActiveTabProps) {
  const {
    agents,
    router,
    setCommissionPlan,
    setCustomPerLot,
    setEditCommissionModal,
    setRejectAgentModal,
  } = p;
  return (
              agents.length === 0 ? (
                <div className="text-center text-xs text-text-tertiary py-12">No active IBs</div>
              ) : (
                <div className="border border-border-primary rounded-md overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[960px]">
                      <thead>
                        <tr className="border-b border-border-primary bg-bg-tertiary/40">
                          {['Name', 'Referral Code', 'Level', 'Referrals', 'Total Earned', 'Pending', 'Joined', 'Actions'].map((col) => (
                            <th key={col} className={cn('text-left px-4 py-2.5 text-xxs font-medium text-text-tertiary uppercase tracking-wide', ['Total Earned', 'Pending'].includes(col) && 'text-right', col === 'Actions' && 'text-right')}>
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {agents.map((agent) => (
                          <tr
                            key={agent.id}
                            onClick={() => router.push(`/business/ib/${agent.id}`)}
                            className="border-b border-border-primary/50 transition-fast hover:bg-bg-hover cursor-pointer"
                            title="View full IB detail + commission history"
                          >
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-1.5">
                                <Users size={12} className="text-text-tertiary" />
                                <span className="text-xs text-text-primary">{agent.user_name}</span>
                              </div>
                              <p className="text-xxs text-text-tertiary mt-0.5">{agent.user_email}</p>
                            </td>
                            <td className="px-4 py-2.5 text-xs text-buy font-mono tabular-nums">{agent.referral_code}</td>
                            <td className="px-4 py-2.5 text-xs text-text-primary">L{agent.level}</td>
                            <td className="px-4 py-2.5 text-xs text-text-primary font-mono tabular-nums">{agent.referral_count}</td>
                            <td className="px-4 py-2.5 text-xs text-success text-right font-mono tabular-nums">${formatMoney(agent.total_earned)}</td>
                            <td className="px-4 py-2.5 text-xs text-warning text-right font-mono tabular-nums">${formatMoney(agent.pending_payout)}</td>
                            <td className="px-4 py-2.5 text-xs text-text-tertiary">{agent.created_at ? new Date(agent.created_at).toLocaleDateString() : '—'}</td>
                            <td className="px-4 py-2.5 text-right">
                              <div className="flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => { setEditCommissionModal(agent); setCommissionPlan(agent.commission_plan_id || 'default'); setCustomPerLot(agent.custom_commission_per_lot?.toString() || ''); }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xxs font-medium bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 transition-fast"
                                >
                                  <Edit size={12} /> Edit
                                </button>
                                <button onClick={() => setRejectAgentModal(agent)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xxs font-medium bg-danger/15 text-danger border border-danger/30 hover:bg-danger/25 transition-fast">
                                  <XCircle size={12} /> Reject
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
