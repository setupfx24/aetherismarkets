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

interface WithdrawalsTableProps {
  setActionModal: Dispatch<SetStateAction<ActionModal | null>>;
  withdrawals: Withdrawal[];
}

export function WithdrawalsTable(p: WithdrawalsTableProps) {
  const {
    setActionModal,
    withdrawals,
  } = p;
  return (
                    <table className="w-full min-w-[1200px]">
                      <thead>
                        <tr className="border-b border-border-primary bg-bg-tertiary/40">
                          {[
                            'ID',
                            'User',
                            'Amount',
                            'Method',
                            'Wallet Address',
                            'Network',
                            'Bank / Payout',
                            'Status',
                            'TX Hash',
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
                        {withdrawals.map((w) => (
                          <tr
                            key={w.id}
                            className="border-b border-border-primary/50 transition-fast hover:bg-bg-hover"
                          >
                            <td className="px-4 py-2.5 text-xs text-text-secondary font-mono tabular-nums">
                              {w.id}
                            </td>
                            <td className="px-4 py-2.5">
                              <p className="text-xs text-text-primary">{w.user_name}</p>
                              <p className="text-xxs text-text-tertiary">{w.user_email}</p>
                            </td>
                            <td className="px-4 py-2.5 text-xs text-sell text-right font-mono tabular-nums">
                              -${formatMoney(w.amount)}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-text-secondary">{w.method}</td>
                            <td className="px-4 py-2.5 max-w-[260px]">
                              {w.crypto_address ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard.writeText(w.crypto_address as string);
                                    toast.success('Wallet address copied');
                                  }}
                                  className="text-xs font-mono text-text-primary break-all text-left hover:text-buy"
                                  title="Click to copy"
                                >
                                  {w.crypto_address}
                                </button>
                              ) : (
                                <span className="text-xxs text-text-tertiary">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-xs">
                              {w.wallet_chain_snapshot ? (
                                <span className="inline-flex px-1.5 py-0.5 rounded-sm text-xxs font-medium uppercase bg-buy/15 text-buy border border-buy/30">
                                  {w.wallet_chain_snapshot}
                                </span>
                              ) : (
                                <span className="text-xxs text-text-tertiary">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 max-w-[220px]">
                              <p className="text-xs text-text-primary break-words">{withdrawalPayoutSummary(w)}</p>
                              {w.bank_details?.user_payout_qr_path ? (
                                <div className="mt-1">
                                  <AuthImage
                                    src={`${getAdminApiBase()}/finance/withdrawals/${w.id}/payout-qr`}
                                    token={adminApi.getToken()}
                                    alt={`Payout QR ${w.id}`}
                                    className="w-10 h-10"
                                  />
                                </div>
                              ) : null}
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={cn(
                                  'inline-flex px-1.5 py-0.5 rounded-sm text-xxs font-medium capitalize',
                                  statusBadge(w.status),
                                )}
                              >
                                {w.status}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 max-w-[180px]">
                              {w.crypto_tx_hash ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard.writeText(w.crypto_tx_hash as string);
                                    toast.success('TX hash copied');
                                  }}
                                  className="text-xxs font-mono text-text-secondary break-all text-left hover:text-buy"
                                  title="Click to copy"
                                >
                                  {w.crypto_tx_hash}
                                </button>
                              ) : (
                                <span className="text-xxs text-text-tertiary">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-text-tertiary font-mono tabular-nums whitespace-nowrap">
                              {formatDate(w.created_at)}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {w.status === 'pending' && (
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setActionModal({
                                        type: 'approve',
                                        target: 'withdrawal',
                                        id: w.id,
                                        userName: w.user_name,
                                        amount: w.amount,
                                        cryptoAddress: w.crypto_address ?? null,
                                        network: w.wallet_chain_snapshot ?? null,
                                      })
                                    }
                                    className="px-2 py-1 rounded-md text-xxs font-medium bg-success/15 text-success border border-success/30 hover:bg-success/25 transition-fast"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setActionModal({
                                        type: 'reject',
                                        target: 'withdrawal',
                                        id: w.id,
                                        userName: w.user_name,
                                        amount: w.amount,
                                      })
                                    }
                                    className="px-2 py-1 rounded-md text-xxs font-medium bg-danger/15 text-danger border border-danger/30 hover:bg-danger/25 transition-fast"
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                              {w.status === 'approved' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActionModal({
                                      type: 'mark-paid',
                                      target: 'withdrawal',
                                      id: w.id,
                                      userName: w.user_name,
                                      amount: w.amount,
                                      cryptoAddress: w.crypto_address ?? null,
                                      network: w.wallet_chain_snapshot ?? null,
                                    })
                                  }
                                  className="px-2 py-1 rounded-md text-xxs font-medium bg-buy/15 text-buy border border-buy/30 hover:bg-buy/25 transition-fast"
                                >
                                  Mark Paid
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
  );
}
