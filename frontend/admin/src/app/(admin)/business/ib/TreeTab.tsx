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

interface TreeTabProps {
  expandedNodes: Set<string>;
  ibReferrals: ReferralUser[];
  ibTree: IBTreeNode[];
  referralsLoading: boolean;
  selectIB: (node: IBTreeNode) => void;
  selectedIB: IBTreeNode | null;
  setTransferModal: Dispatch<SetStateAction<{ userId: string; userName: string; currentIbId?: string } | null>>;
  setTransferTargetIb: Dispatch<SetStateAction<string>>;
  toggleNode: (id: string) => void;
  treeLoading: boolean;
  unassignedLoading: boolean;
  unassignedUsers: UnassignedUser[];
}

export function TreeTab(p: TreeTabProps) {
  const {
    expandedNodes,
    ibReferrals,
    ibTree,
    referralsLoading,
    selectIB,
    selectedIB,
    setTransferModal,
    setTransferTargetIb,
    toggleNode,
    treeLoading,
    unassignedLoading,
    unassignedUsers,
  } = p;
  return (
              /* ── IB Tree Tab ─────────────────────────────────────────── */
              <div className="space-y-4">
                {treeLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 size={20} className="animate-spin text-text-tertiary" />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Left: IB Tree */}
                    <div className="border border-border-primary rounded-md overflow-hidden">
                      <div className="px-3 py-2 bg-bg-tertiary/40 border-b border-border-primary flex items-center gap-1.5">
                        <GitBranch size={13} className="text-text-tertiary" />
                        <span className="text-xs font-medium text-text-primary">IB Hierarchy</span>
                        <span className="ml-auto text-xxs text-text-tertiary">{ibTree.length} root IB{ibTree.length !== 1 ? 's' : ''}</span>
                      </div>
                      {ibTree.length === 0 ? (
                        <div className="text-center text-xs text-text-tertiary py-10">No IBs found</div>
                      ) : (
                        <div className="max-h-[500px] overflow-y-auto">
                          {ibTree.map((node) => (
                            <IBTreeNodeRow
                              key={node.id}
                              node={node}
                              depth={0}
                              expanded={expandedNodes}
                              onToggle={toggleNode}
                              selected={selectedIB?.id}
                              onSelect={selectIB}
                              onTransfer={(userId, userName) => { setTransferModal({ userId, userName }); setTransferTargetIb(''); }}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Right: Selected IB Users */}
                    <div className="border border-border-primary rounded-md overflow-hidden">
                      {!selectedIB ? (
                        <div className="flex flex-col items-center justify-center py-16 text-center">
                          <GitBranch size={24} className="text-text-tertiary mb-2" />
                          <p className="text-xs text-text-tertiary">Click an IB on the left to view its users</p>
                        </div>
                      ) : (
                        <>
                          <div className="px-3 py-2 bg-bg-tertiary/40 border-b border-border-primary">
                            <div className="flex items-center justify-between">
                              <div>
                                <span className="text-xs font-medium text-text-primary">{selectedIB.name || selectedIB.email}</span>
                                <span className="ml-2 text-xxs text-text-tertiary font-mono">{selectedIB.referral_code}</span>
                              </div>
                              <div className="flex items-center gap-2 text-xxs text-text-tertiary">
                                <span>{selectedIB.referral_count} user{selectedIB.referral_count !== 1 ? 's' : ''}</span>
                                <span>{selectedIB.children.length} sub-IB{selectedIB.children.length !== 1 ? 's' : ''}</span>
                              </div>
                            </div>
                          </div>
                          {referralsLoading ? (
                            <div className="flex items-center justify-center py-8">
                              <Loader2 size={16} className="animate-spin text-text-tertiary" />
                            </div>
                          ) : ibReferrals.length === 0 ? (
                            <div className="text-center text-xs text-text-tertiary py-10">No users under this IB</div>
                          ) : (
                            <div className="max-h-[460px] overflow-y-auto">
                              {ibReferrals.map((u) => (
                                <div key={u.user_id} className="flex items-center justify-between px-3 py-2.5 border-b border-border-primary/50 hover:bg-bg-hover transition-fast">
                                  <div className="min-w-0">
                                    <p className="text-xs text-text-primary truncate">{u.name || u.email}</p>
                                    <p className="text-xxs text-text-tertiary truncate">{u.email}</p>
                                    <p className="text-xxs text-text-tertiary mt-0.5">{u.trades} trade{u.trades !== 1 ? 's' : ''} · ${formatMoney(u.commission_generated)} comm.</p>
                                  </div>
                                  <button
                                    onClick={() => { setTransferModal({ userId: u.user_id, userName: u.name || u.email, currentIbId: selectedIB.id }); setTransferTargetIb(''); }}
                                    className="ml-2 shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-xxs font-medium bg-primary/10 text-primary border border-primary/25 hover:bg-primary/20 transition-fast"
                                  >
                                    <ArrowRightLeft size={11} /> Transfer
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Unassigned Users Section */}
                <div className="border border-border-primary rounded-md overflow-hidden">
                  <div className="px-3 py-2 bg-bg-tertiary/40 border-b border-border-primary flex items-center gap-1.5">
                    <UserX size={13} className="text-text-tertiary" />
                    <span className="text-xs font-medium text-text-primary">Unassigned Users</span>
                    <span className="ml-auto text-xxs text-text-tertiary">{unassignedUsers.length} user{unassignedUsers.length !== 1 ? 's' : ''} not under any IB</span>
                  </div>
                  {unassignedLoading ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 size={16} className="animate-spin text-text-tertiary" />
                    </div>
                  ) : unassignedUsers.length === 0 ? (
                    <div className="text-center text-xs text-text-tertiary py-8">All users are assigned to an IB</div>
                  ) : (
                    <div className="overflow-x-auto max-h-[320px] overflow-y-auto">
                      <table className="w-full min-w-[600px]">
                        <thead className="sticky top-0 bg-bg-secondary">
                          <tr className="border-b border-border-primary">
                            {['Name', 'Email', 'Joined', 'Action'].map((col) => (
                              <th key={col} className={cn('text-left px-4 py-2 text-xxs font-medium text-text-tertiary uppercase tracking-wide', col === 'Action' && 'text-right')}>
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {unassignedUsers.map((u) => (
                            <tr key={u.user_id} className="border-b border-border-primary/50 hover:bg-bg-hover transition-fast">
                              <td className="px-4 py-2.5 text-xs text-text-primary">{u.name || '—'}</td>
                              <td className="px-4 py-2.5 text-xs text-text-secondary">{u.email}</td>
                              <td className="px-4 py-2.5 text-xs text-text-tertiary">{u.created_at ? new Date(u.created_at).toLocaleDateString() : '—'}</td>
                              <td className="px-4 py-2.5 text-right">
                                <button
                                  onClick={() => { setTransferModal({ userId: u.user_id, userName: u.name || u.email }); setTransferTargetIb(''); }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xxs font-medium bg-buy/10 text-buy border border-buy/25 hover:bg-buy/20 transition-fast"
                                >
                                  <ArrowRightLeft size={11} /> Assign to IB
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
  );
}
