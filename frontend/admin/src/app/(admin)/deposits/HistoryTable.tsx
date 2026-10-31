'use client';

import type { Dispatch, SetStateAction } from 'react';
import { cn } from '@/lib/utils';
import { adminApi, getAdminApiBase } from '@/lib/api';
import toast from 'react-hot-toast';
import {
  Deposit, Withdrawal, TransactionRecord, ActionModal,
  statusBadge, statusLabel, formatMoney, formatDate, withdrawalPayoutSummary,
} from './_shared';
import { AuthImage } from './_components';

interface HistoryTableProps {
  transactions: TransactionRecord[];
}

export function HistoryTable(p: HistoryTableProps) {
  const {
    transactions,
  } = p;
  return (
                    <table className="w-full min-w-[800px]">
                      <thead>
                        <tr className="border-b border-border-primary bg-bg-tertiary/40">
                          {['Type', 'User', 'Amount', 'Description', 'Date'].map(
                            (h) => (
                              <th
                                key={h}
                                className="px-3 py-2 text-left text-xxs font-semibold text-text-tertiary uppercase tracking-wider"
                              >
                                {h}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-primary">
                        {(transactions as TransactionRecord[]).map((t) => {
                          const isPositive = t.amount >= 0;
                          const typeLabel = t.type === 'admin_commission' ? 'Admin Commission'
                            : t.type === 'ib_commission' ? 'IB Commission'
                            : t.type === 'performance_fee' ? 'Performance Fee'
                            : t.type === 'management_fee' ? 'Management Fee'
                            : t.type === 'master_commission' ? 'Master Commission'
                            : t.type === 'commission' ? 'Trade Commission'
                            : t.type === 'deposit' ? 'Deposit'
                            : t.type === 'withdrawal' ? 'Withdrawal'
                            : t.type;
                          const typeBadge = t.type === 'admin_commission' ? 'bg-purple-500/15 text-purple-600'
                            : t.type === 'ib_commission' ? 'bg-blue-500/15 text-blue-600'
                            : t.type === 'performance_fee' || t.type === 'management_fee' || t.type === 'master_commission'
                              ? 'bg-indigo-500/15 text-indigo-600'
                            : t.type === 'deposit' ? 'bg-success/15 text-success'
                            : t.type === 'withdrawal' ? 'bg-danger/15 text-danger'
                            : 'bg-text-tertiary/15 text-text-tertiary';
                          return (
                            <tr key={t.id} className="hover:bg-bg-hover/40 transition-fast">
                              <td className="px-3 py-2.5">
                                <span className={cn('inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize', typeBadge)}>
                                  {typeLabel}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-xs">
                                <div className="font-medium text-text-primary">{t.user_name || '—'}</div>
                                <div className="text-text-tertiary text-[10px]">{t.user_email || t.user_id?.slice(0, 8)}</div>
                              </td>
                              <td className="px-3 py-2.5 text-xs font-mono font-semibold">
                                <span className={isPositive ? 'text-success' : 'text-danger'}>
                                  {isPositive ? '+' : ''}{formatMoney(t.amount)}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-xs text-text-secondary max-w-[300px] truncate">
                                {t.description || '—'}
                              </td>
                              <td className="px-3 py-2.5 text-xxs text-text-tertiary whitespace-nowrap">
                                {formatDate(t.created_at)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
  );
}
