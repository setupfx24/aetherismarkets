'use client';

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { adminApi, getAdminApiBase } from '@/lib/api';
import toast from 'react-hot-toast';
import { downloadReportPdf, fmtMoney, fmtWhen } from '@/lib/pdf';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  History,
  Loader2,
  X,
} from 'lucide-react';


import {
  TabId, StatusFilter, Deposit, WithdrawalBankDetails, Withdrawal,
  TransactionRecord, ActionModal, TABS, STATUS_FILTERS,
  statusBadge, statusLabel, formatMoney, formatDate, withdrawalPayoutSummary, PAGE_SIZE,
} from './_shared';
import { AuthImage } from './_components';
import { DepositsTable } from './DepositsTable';
import { WithdrawalsTable } from './WithdrawalsTable';
import { HistoryTable } from './HistoryTable';

export default function DepositsPage() {
  const [activeTab, setActiveTab] = useState<TabId>('deposits');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending');
  // Method filter — client-side, so admin can isolate "local_banking" rows
  // from older razorpay / manual test entries cluttering the queue.
  const [methodFilter, setMethodFilter] = useState<'all' | 'local_banking' | 'manual' | 'razorpay' | 'wallet_connect'>('all');
  const [page, setPage] = useState(1);

  const [deposits, setDeposits] = useState<Deposit[]>([]);
  const [depositsTotal, setDepositsTotal] = useState(0);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [withdrawalsTotal, setWithdrawalsTotal] = useState(0);

  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [transactionsTotal, setTransactionsTotal] = useState(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [actionModal, setActionModal] = useState<ActionModal | null>(null);
  // Set-payment-link modal for local-banking deposits. Separate from the
  // approve/reject modal so the form fields don't have to coexist.
  const [linkModal, setLinkModal] = useState<{ id: string; userName: string; amount: number } | null>(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkMessage, setLinkMessage] = useState('');
  const [linkSubmitting, setLinkSubmitting] = useState(false);

  const [actionNote, setActionNote] = useState('');
  const [actionReason, setActionReason] = useState('');
  const [actionTxHash, setActionTxHash] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  const fetchDeposits = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string> = {
        page: String(page),
        per_page: String(PAGE_SIZE),
      };

      let endpoint: string;
      if (statusFilter === 'pending') {
        endpoint = '/finance/deposits/pending';
      } else {
        endpoint = '/finance/deposits';
        if (statusFilter !== 'all') params.status = statusFilter;
      }

      const res = await adminApi.get<{ items: Deposit[]; total: number }>(
        endpoint,
        params,
      );
      setDeposits(res.items || []);
      setDepositsTotal(res.total || 0);
    } catch (e: any) {
      setError(e.message);
      setDeposits([]);
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  const fetchWithdrawals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string> = {
        page: String(page),
        per_page: String(PAGE_SIZE),
      };

      let endpoint: string;
      if (statusFilter === 'pending') {
        endpoint = '/finance/withdrawals/pending';
      } else {
        endpoint = '/finance/withdrawals';
        if (statusFilter !== 'all') params.status = statusFilter;
      }

      const res = await adminApi.get<{ items: Withdrawal[]; total: number }>(
        endpoint,
        params,
      );
      setWithdrawals(res.items || []);
      setWithdrawalsTotal(res.total || 0);
    } catch (e: any) {
      setError(e.message);
      setWithdrawals([]);
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string> = {
        page: String(page),
        per_page: String(PAGE_SIZE),
      };
      const res = await adminApi.get<{ items: TransactionRecord[]; total: number }>(
        '/transactions', params,
      );
      setTransactions(res.items || []);
      setTransactionsTotal(res.total || 0);
    } catch (e: any) {
      setError(e.message);
      setTransactions([]);
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    if (activeTab === 'deposits') fetchDeposits();
    else if (activeTab === 'withdrawals') fetchWithdrawals();
    else fetchTransactions();
  }, [activeTab, fetchDeposits, fetchWithdrawals, fetchTransactions]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, statusFilter]);

  const handleAction = async () => {
    if (!actionModal) return;
    if (actionLoading) return;  // in-flight guard: never fire a money action twice
    if (actionModal.type === 'reject' && !actionReason.trim()) {
      toast.error('Reason is required for rejection');
      return;
    }
    if (actionModal.type === 'mark-paid' && !actionTxHash.trim()) {
      toast.error('Transaction hash / reference is required');
      return;
    }

    setActionLoading(true);
    try {
      const basePath =
        actionModal.target === 'deposit'
          ? `/finance/deposits/${actionModal.id}`
          : `/finance/withdrawals/${actionModal.id}`;

      if (actionModal.type === 'approve') {
        await adminApi.post(`${basePath}/approve`, {
          note: actionNote.trim() || undefined,
        });
        toast.success('Approved successfully');
      } else if (actionModal.type === 'mark-paid') {
        await adminApi.post(`${basePath}/mark-paid`, {
          tx_hash: actionTxHash.trim(),
          notes: actionNote.trim() || undefined,
        });
        toast.success('Withdrawal marked as paid');
      } else {
        await adminApi.post(`${basePath}/reject`, {
          reason: actionReason.trim(),
        });
        toast.success('Rejected successfully');
      }

      setActionModal(null);
      setActionNote('');
      setActionReason('');
      setActionTxHash('');

      if (activeTab === 'deposits') fetchDeposits();
      else fetchWithdrawals();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setActionLoading(false);
    }
  };

  const submitPaymentLink = async () => {
    if (!linkModal) return;
    const url = linkUrl.trim();
    if (!url) {
      toast.error('Payment link is required');
      return;
    }
    if (!/^(https?:\/\/|upi:\/\/)/i.test(url)) {
      toast.error('Link must start with http://, https://, or upi://');
      return;
    }
    setLinkSubmitting(true);
    try {
      await adminApi.post(`/finance/deposits/${linkModal.id}/payment-link`, {
        payment_link: url,
        message: linkMessage.trim() || undefined,
      });
      toast.success('Payment link sent to the user');
      setLinkModal(null);
      setLinkUrl('');
      setLinkMessage('');
      fetchDeposits();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not attach link');
    } finally {
      setLinkSubmitting(false);
    }
  };

  const currentItems = activeTab === 'deposits' ? deposits : activeTab === 'withdrawals' ? withdrawals : transactions;
  const currentTotal = activeTab === 'deposits' ? depositsTotal : activeTab === 'withdrawals' ? withdrawalsTotal : transactionsTotal;
  const totalPages = Math.max(1, Math.ceil(currentTotal / PAGE_SIZE));

  const handleExportPdf = () => {
    if (currentItems.length === 0) { toast.error('Nothing to export'); return; }
    const stamp = new Date().toISOString().slice(0, 10);
    if (activeTab === 'deposits') {
      void downloadReportPdf({
        title: 'Deposits Report',
        subtitleLines: [`Status: ${statusFilter}`, methodFilter !== 'all' ? `Method: ${methodFilter}` : ''].filter(Boolean),
        columns: [
          { header: 'ID', mono: true }, { header: 'User' }, { header: 'Amount', align: 'right', mono: true },
          { header: 'Method' }, { header: 'Transaction ID', mono: true }, { header: 'Status' }, { header: 'Date', mono: true },
        ],
        rows: deposits.map((d) => [d.id, d.user_name || d.user_email || '—', fmtMoney(d.amount), d.method, d.transaction_id || '—', statusLabel(d.status), fmtWhen(d.created_at)]),
        filename: `swisscresta-deposits-${stamp}.pdf`,
      });
    } else if (activeTab === 'withdrawals') {
      void downloadReportPdf({
        title: 'Withdrawals Report',
        subtitleLines: [`Status: ${statusFilter}`],
        columns: [
          { header: 'ID', mono: true }, { header: 'User' }, { header: 'Amount', align: 'right', mono: true },
          { header: 'Method' }, { header: 'Status' }, { header: 'Date', mono: true },
        ],
        rows: withdrawals.map((w) => [w.id, w.user_name || w.user_email || '—', fmtMoney(w.amount), w.method, statusLabel(w.status), fmtWhen(w.created_at)]),
        filename: `swisscresta-withdrawals-${stamp}.pdf`,
      });
    } else {
      void downloadReportPdf({
        title: 'Money-flow History',
        columns: [
          { header: 'Type' }, { header: 'User' }, { header: 'Amount', align: 'right', mono: true },
          { header: 'Description' }, { header: 'Date', mono: true },
        ],
        rows: transactions.map((t) => [t.type, t.user_name || t.user_email || '—', fmtMoney(t.amount), t.description || '—', fmtWhen(t.created_at)]),
        filename: `swisscresta-money-history-${stamp}.pdf`,
      });
    }
  };

  return (
    <>
      <div className="p-3 sm:p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-lg font-semibold text-text-primary">Deposits & Withdrawals</h1>
            <p className="text-xxs text-text-tertiary mt-0.5">
              Review and manage funding requests
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border-primary bg-bg-secondary text-xs font-medium text-text-primary transition-fast hover:bg-bg-hover shrink-0"
          >
            <FileText size={14} className="text-text-secondary" /> Download PDF
          </button>
        </div>

        <div className="bg-bg-secondary border border-border-primary rounded-md">
          {/* Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-primary">
            <div className="flex gap-1 p-1 overflow-x-auto max-w-full">
              {TABS.map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-fast',
                      activeTab === t.id
                        ? 'bg-bg-hover text-text-primary border border-border-primary'
                        : 'text-text-secondary hover:text-text-primary hover:bg-bg-hover/60',
                    )}
                  >
                    <Icon size={13} />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Status filter — hide for history tab */}
            <div className={cn('px-3 pb-2 sm:pb-0 flex flex-wrap items-center gap-2', activeTab === 'history' && 'hidden')}>
              {/* Method filter — only meaningful on the Deposits tab. */}
              {activeTab === 'deposits' && (
                <>
                  <span className="text-xxs text-text-tertiary">Method:</span>
                  <div className="relative">
                    <select
                      value={methodFilter}
                      onChange={(e) => setMethodFilter(e.target.value as typeof methodFilter)}
                      className="text-xs py-1 pl-2 pr-7 appearance-none bg-bg-input border border-border-primary rounded-md text-text-primary"
                    >
                      <option value="all">All</option>
                      <option value="local_banking">Local Banking</option>
                      <option value="manual">Manual / Bank</option>
                      <option value="wallet_connect">Crypto on-chain</option>
                      <option value="razorpay">Razorpay (legacy)</option>
                    </select>
                    <ChevronDown
                      size={12}
                      className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-text-tertiary"
                    />
                  </div>
                </>
              )}
              <span className="text-xxs text-text-tertiary">Status:</span>
              <div className="relative">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  className="text-xs py-1 pl-2 pr-7 appearance-none bg-bg-input border border-border-primary rounded-md text-text-primary"
                >
                  {STATUS_FILTERS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={12}
                  className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-text-tertiary"
                />
              </div>
            </div>
          </div>

          {/* Content */}
          <div className="p-0">
            {loading ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 size={20} className="animate-spin text-text-tertiary" />
              </div>
            ) : error ? (
              <div className="text-center py-16 text-xs text-danger">{error}</div>
            ) : currentItems.length === 0 ? (
              <div className="text-center py-16 text-xs text-text-tertiary">
                No {activeTab} found
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  {activeTab === 'deposits' ? (
                  <DepositsTable
                    deposits={deposits}
                    error={error}
                    fetchDeposits={fetchDeposits}
                    methodFilter={methodFilter}
                    setActionModal={setActionModal}
                    setLinkMessage={setLinkMessage}
                    setLinkModal={setLinkModal}
                    setLinkUrl={setLinkUrl}
                  />
                  ) : activeTab === 'withdrawals' ? (
                  <WithdrawalsTable
                    setActionModal={setActionModal}
                    withdrawals={withdrawals}
                  />
                  ) : activeTab === 'history' ? (
                  <HistoryTable
                    transactions={transactions}
                  />
                  ) : null}
                </div>

                {/* Pagination */}
                {totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-border-primary flex items-center justify-between">
                    <p className="text-xxs text-text-tertiary">
                      Showing {(page - 1) * PAGE_SIZE + 1}–
                      {Math.min(page * PAGE_SIZE, currentTotal)} of {currentTotal}
                    </p>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => p - 1)}
                        className="p-1.5 rounded-md border border-border-primary text-text-secondary hover:bg-bg-hover disabled:opacity-30 disabled:pointer-events-none transition-fast"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span className="px-2 text-xs text-text-secondary font-mono tabular-nums">
                        {page} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => p + 1)}
                        className="p-1.5 rounded-md border border-border-primary text-text-secondary hover:bg-bg-hover disabled:opacity-30 disabled:pointer-events-none transition-fast"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Action modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg-base/70">
          <div className="w-full max-w-md bg-bg-secondary border border-border-primary rounded-md shadow-modal animate-fade-in">
            <div className="flex items-center justify-between px-4 py-3 border-b border-border-primary">
              <h2 className="text-sm font-semibold text-text-primary capitalize">
                {actionModal.type === 'mark-paid' ? 'Mark as paid' : actionModal.type} {actionModal.target}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setActionModal(null);
                  setActionNote('');
                  setActionReason('');
                  setActionTxHash('');
                }}
                className="p-1 rounded-md text-text-tertiary hover:text-text-primary hover:bg-bg-hover transition-fast"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 space-y-4">
              <div className="p-3 rounded-md bg-bg-tertiary border border-border-primary space-y-2">
                <div>
                  <p className="text-xxs text-text-tertiary">User</p>
                  <p className="text-xs text-text-primary font-medium">{actionModal.userName}</p>
                </div>
                <div>
                  <p className="text-xxs text-text-tertiary">Amount</p>
                  <p className="text-sm text-text-primary font-mono tabular-nums">
                    ${formatMoney(actionModal.amount)}
                  </p>
                </div>
                {actionModal.cryptoAddress && (
                  <div>
                    <p className="text-xxs text-text-tertiary">Send to wallet</p>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(actionModal.cryptoAddress as string);
                        toast.success('Address copied');
                      }}
                      className="text-xs text-text-primary font-mono break-all text-left hover:text-buy"
                      title="Click to copy"
                    >
                      {actionModal.cryptoAddress}
                    </button>
                  </div>
                )}
                {actionModal.network && (
                  <div>
                    <p className="text-xxs text-text-tertiary">Network</p>
                    <span className="inline-flex px-1.5 py-0.5 rounded-sm text-xxs font-medium uppercase bg-buy/15 text-buy border border-buy/30">
                      {actionModal.network}
                    </span>
                  </div>
                )}
              </div>

              {actionModal.type === 'approve' ? (
                <div>
                  <label className="block text-xxs text-text-tertiary mb-1">
                    Note (optional)
                  </label>
                  <textarea
                    value={actionNote}
                    onChange={(e) => setActionNote(e.target.value)}
                    rows={3}
                    placeholder="Add an optional note..."
                    className="w-full px-3 py-2 text-xs bg-bg-input border border-border-primary rounded-md placeholder:text-text-tertiary transition-fast focus:border-buy resize-none"
                  />
                </div>
              ) : actionModal.type === 'mark-paid' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xxs text-text-tertiary mb-1">
                      Transaction hash / reference <span className="text-danger">*</span>
                    </label>
                    <input
                      type="text"
                      value={actionTxHash}
                      onChange={(e) => setActionTxHash(e.target.value)}
                      placeholder="0x… (on-chain tx) or bank reference"
                      className="w-full px-3 py-2 text-xs font-mono bg-bg-input border border-border-primary rounded-md placeholder:text-text-tertiary transition-fast focus:border-buy"
                    />
                    <p className="text-xxs text-text-tertiary mt-1">
                      This is shown to the user as proof of payment. Paste the on-chain
                      tx hash you signed, or your bank/UPI reference.
                    </p>
                  </div>
                  <div>
                    <label className="block text-xxs text-text-tertiary mb-1">
                      Internal notes (optional)
                    </label>
                    <textarea
                      value={actionNote}
                      onChange={(e) => setActionNote(e.target.value)}
                      rows={2}
                      placeholder="Visible only in the audit log"
                      className="w-full px-3 py-2 text-xs bg-bg-input border border-border-primary rounded-md placeholder:text-text-tertiary transition-fast focus:border-buy resize-none"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xxs text-text-tertiary mb-1">
                    Reason <span className="text-danger">*</span>
                  </label>
                  <textarea
                    value={actionReason}
                    onChange={(e) => setActionReason(e.target.value)}
                    rows={3}
                    placeholder="Provide a reason for rejection..."
                    className="w-full px-3 py-2 text-xs bg-bg-input border border-border-primary rounded-md placeholder:text-text-tertiary transition-fast focus:border-buy resize-none"
                  />
                </div>
              )}
            </div>

            <div className="px-4 py-3 border-t border-border-primary flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setActionModal(null);
                  setActionNote('');
                  setActionReason('');
                  setActionTxHash('');
                }}
                className="px-3 py-1.5 text-xs text-text-secondary border border-border-primary rounded-md hover:bg-bg-hover transition-fast"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleAction}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium rounded-md transition-fast inline-flex items-center gap-1.5',
                  actionModal.type === 'approve'
                    ? 'bg-success text-white hover:bg-success/80'
                    : actionModal.type === 'mark-paid'
                      ? 'bg-buy text-white hover:bg-buy/80'
                      : 'bg-danger text-white hover:bg-danger/80',
                  actionLoading && 'opacity-50 pointer-events-none',
                )}
              >
                {actionLoading && <Loader2 size={12} className="animate-spin" />}
                {actionModal.type === 'approve'
                  ? 'Confirm Approval'
                  : actionModal.type === 'mark-paid'
                    ? 'Confirm Paid'
                    : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Set Payment Link modal (local-banking flow). Admin pastes a URL
          + optional message; backend notifies the user in-app and emails
          the link. */}
      {linkModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => !linkSubmitting && setLinkModal(null)}
        >
          <div
            className="w-full max-w-md rounded-md bg-bg-card border border-border-primary shadow-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-border-primary">
              <h3 className="text-sm font-semibold text-text-primary">
                Send payment link
              </h3>
              <p className="text-xxs text-text-tertiary mt-0.5">
                {linkModal.userName} · ${linkModal.amount.toLocaleString()}
              </p>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block text-xxs text-text-tertiary mb-1">
                  Payment URL <span className="text-danger">*</span>
                </label>
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://rzp.io/... or upi://pay?..."
                  className="w-full px-3 py-2 text-xs bg-bg-input border border-border-primary rounded-md placeholder:text-text-tertiary transition-fast focus:border-accent"
                />
              </div>
              <div>
                <label className="block text-xxs text-text-tertiary mb-1">
                  Message <span className="text-text-tertiary">(optional)</span>
                </label>
                <textarea
                  value={linkMessage}
                  onChange={(e) => setLinkMessage(e.target.value)}
                  rows={2}
                  placeholder="Shown to the user in the notification + email"
                  className="w-full px-3 py-2 text-xs bg-bg-input border border-border-primary rounded-md placeholder:text-text-tertiary transition-fast focus:border-accent resize-none"
                />
              </div>
            </div>
            <div className="px-4 py-3 border-t border-border-primary flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLinkModal(null)}
                className="px-3 py-1.5 text-xs text-text-secondary border border-border-primary rounded-md hover:bg-bg-hover transition-fast"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={linkSubmitting}
                onClick={() => void submitPaymentLink()}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium rounded-md transition-fast inline-flex items-center gap-1.5 bg-accent text-white hover:bg-accent/80',
                  linkSubmitting && 'opacity-50 pointer-events-none',
                )}
              >
                {linkSubmitting && <Loader2 size={12} className="animate-spin" />}
                Send link
              </button>
            </div>
          </div>
        </div>
      )}

    </>
  );
}
