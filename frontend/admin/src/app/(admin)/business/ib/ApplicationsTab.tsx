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

interface ApplicationsTabProps {
  applications: IBApplication[];
  setApproveModal: Dispatch<SetStateAction<IBApplication | null>>;
  setRejectModal: Dispatch<SetStateAction<IBApplication | null>>;
}

export function ApplicationsTab(p: ApplicationsTabProps) {
  const {
    applications,
    setApproveModal,
    setRejectModal,
  } = p;
  return (
              applications.length === 0 ? (
                <div className="text-center text-xs text-text-tertiary py-12">No pending applications</div>
              ) : (
                <div className="border border-border-primary rounded-md overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[800px]">
                      <thead>
                        <tr className="border-b border-border-primary bg-bg-tertiary/40">
                          {['Name', 'Email', 'Status', 'Applied', 'Actions'].map((col) => (
                            <th key={col} className={cn('text-left px-4 py-2.5 text-xxs font-medium text-text-tertiary uppercase tracking-wide', col === 'Actions' && 'text-right')}>
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {applications.map((app) => (
                          <tr key={app.id} className="border-b border-border-primary/50 transition-fast hover:bg-bg-hover">
                            <td className="px-4 py-2.5 text-xs text-text-primary">{app.user_name || '—'}</td>
                            <td className="px-4 py-2.5 text-xs text-text-secondary">{app.user_email}</td>
                            <td className="px-4 py-2.5"><span className="text-xxs px-1.5 py-0.5 rounded-sm bg-warning/15 text-warning font-medium">{app.status}</span></td>
                            <td className="px-4 py-2.5 text-xs text-text-tertiary">{app.created_at ? new Date(app.created_at).toLocaleDateString() : '—'}</td>
                            <td className="px-4 py-2.5 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button onClick={() => setApproveModal(app)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xxs font-medium bg-success/15 text-success border border-success/30 hover:bg-success/25 transition-fast">
                                  <CheckCircle size={12} /> Approve
                                </button>
                                <button onClick={() => setRejectModal(app)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xxs font-medium bg-danger/15 text-danger border border-danger/30 hover:bg-danger/25 transition-fast">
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
