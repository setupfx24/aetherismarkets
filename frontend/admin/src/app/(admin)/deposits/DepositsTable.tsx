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

interface DepositsTableProps {
  deposits: Deposit[];
  error: string | null;
  fetchDeposits: () => void | Promise<void>;
  methodFilter: 'all' | 'local_banking' | 'manual' | 'razorpay' | 'wallet_connect';
  setActionModal: Dispatch<SetStateAction<ActionModal | null>>;
  setLinkMessage: Dispatch<SetStateAction<string>>;
  setLinkModal: Dispatch<SetStateAction<{ id: string; userName: string; amount: number } | null>>;
  setLinkUrl: Dispatch<SetStateAction<string>>;
}

export function DepositsTable(p: DepositsTableProps) {
  const {
    deposits,
    error,
    fetchDeposits,
    methodFilter,
    setActionModal,
    setLinkMessage,
    setLinkModal,
    setLinkUrl,
  } = p;
  return (
                    <table className="w-full min-w-[1000px]" data-tab="deposits">
                      <thead>
                        <tr className="border-b border-border-primary bg-bg-tertiary/40">
                          {[
                            'ID',
                            'User',
                            'Amount',
                            'Method',
                            'Transaction ID',
                            'Screenshot',
                            'Status',
                            'Date',
                            'Actions',
                          ].map((col) => (
                            <th
                              key={col}
                              className={cn(
                                'text-left px-4 py-2.5 text-xxs font-medium text-text-tertiary uppercase tracking-wide',
                                col === 'Amount' && 'text-right',
                                col === 'Actions' && 'text-right',
                              )}
                            >
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {deposits
                          .filter((d) => methodFilter === 'all' || d.method === methodFilter)
                          .map((d) => (
                          <tr
                            key={d.id}
                            className="border-b border-border-primary/50 transition-fast hover:bg-bg-hover"
                          >
                            <td className="px-4 py-2.5 text-xs text-text-secondary font-mono tabular-nums">
                              {d.id}
                            </td>
                            <td className="px-4 py-2.5">
                              <p className="text-xs text-text-primary">{d.user_name}</p>
                              <p className="text-xxs text-text-tertiary">{d.user_email}</p>
                            </td>
                            <td className="px-4 py-2.5 text-xs text-text-primary text-right font-mono tabular-nums">
                              ${formatMoney(d.amount)}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-text-secondary">{d.method}</td>
                            <td className="px-4 py-2.5 text-xs text-text-secondary font-mono tabular-nums">
                              {d.transaction_id}
                            </td>
                            <td className="px-4 py-2.5">
                              {d.screenshot_url ? (
                                <AuthImage
                                  src={`${getAdminApiBase()}/finance/deposits/${d.id}/screenshot`}
                                  token={adminApi.getToken()}
                                  alt={`Deposit proof ${d.id}`}
                                  className="w-12 h-12"
                                />
                              ) : (
                                <span className="text-xxs text-text-tertiary">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={cn(
                                  'inline-flex px-1.5 py-0.5 rounded-sm text-xxs font-medium capitalize',
                                  statusBadge(d.status),
                                )}
                              >
                                {statusLabel(d.status)}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-xs text-text-tertiary font-mono tabular-nums whitespace-nowrap">
                              {formatDate(d.created_at)}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {d.status === 'pending' && (
                                <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                  {/* Local-banking flow — admin has two paths:
                                      1. Approve & Razorpay (default) — auto-creates a Razorpay order
                                         server-side for the user's locked amount. User pays via
                                         Razorpay popup; webhook credits automatically.
                                      2. Set custom link — for cases where admin wants to share a
                                         non-Razorpay URL (custom invoice, bank instructions, UPI VPA). */}
                                  {d.method === 'local_banking' && !d.payment_link && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          try {
                                            await adminApi.post(`/finance/deposits/${d.id}/approve-razorpay`, {});
                                            toast.success('Approved — user can now pay via Razorpay');
                                            await fetchDeposits();
                                          } catch (e: any) {
                                            toast.error(e?.message || 'Failed to approve');
                                          }
                                        }}
                                        className="px-2 py-1 rounded-md text-xxs font-medium bg-buy/15 text-buy border border-buy/30 hover:bg-buy/25 transition-fast"
                                        title="Approve the request — user picks the amount and pays via Razorpay"
                                      >
                                        Approve & Razorpay
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setLinkUrl('');
                                          setLinkMessage('');
                                          setLinkModal({
                                            id: d.id,
                                            userName: d.user_name,
                                            amount: d.amount,
                                          });
                                        }}
                                        className="px-2 py-1 rounded-md text-xxs font-medium bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-fast"
                                        title="Share a custom payment URL instead of using Razorpay"
                                      >
                                        Custom link
                                      </button>
                                    </>
                                  )}
                                  {/* Standalone Approve is the manual mark-paid
                                      path for proof-uploaded deposits (crypto,
                                      manual UPI, etc.). Hidden for fresh
                                      local_banking requests where the admin
                                      should pick Approve & Razorpay or Custom
                                      link instead — those two flows manage the
                                      approval lifecycle themselves. */}
                                  {!(d.method === 'local_banking' && !d.payment_link) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActionModal({
                                          type: 'approve',
                                          target: 'deposit',
                                          id: d.id,
                                          userName: d.user_name,
                                          amount: d.amount,
                                        })
                                      }
                                      className="px-2 py-1 rounded-md text-xxs font-medium bg-success/15 text-success border border-success/30 hover:bg-success/25 transition-fast"
                                    >
                                      Approve
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setActionModal({
                                        type: 'reject',
                                        target: 'deposit',
                                        id: d.id,
                                        userName: d.user_name,
                                        amount: d.amount,
                                      })
                                    }
                                    className="px-2 py-1 rounded-md text-xxs font-medium bg-danger/15 text-danger border border-danger/30 hover:bg-danger/25 transition-fast"
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
  );
}
