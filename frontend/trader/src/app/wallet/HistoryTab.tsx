'use client';

import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import type { Dispatch, SetStateAction } from 'react';
import { useRouter } from 'next/navigation';
import { formatCurrency } from '@/lib/formatters';
import api, { getApiBase } from '@/lib/api/client';
import {
  Wallet as WalletIcon, CreditCard, ArrowUpFromLine, ArrowLeftRight,
  History as HistoryIcon, ChevronDown, RefreshCcw, CheckCircle2, Hourglass, FileText,
} from 'lucide-react';
import { downloadWalletStatementPdf } from '@/lib/pdf/walletStatementPdf';
import Pagination, { usePagination } from '@/components/ui/Pagination';
import {
  LiveAccountRow, WalletData, WalletListItem, ManualBankDetailsResponse,
  prettyMethod, fmtHistoryDate, WITHDRAW_NETWORK_OPTIONS, MAIN_WALLET_OPTION_ID,
} from './_shared';
import { FundsDropdown, ContinueButton, Stepper } from './_components';

interface HistoryTabProps {
  wallet: WalletData | null;
  historyItems: WalletListItem[];
  historyLoading: boolean;
  historyPager: ReturnType<typeof usePagination<WalletListItem>>;
  fmt: (n: number) => string;
  userEmail: string;
  userFullName: string;
}

export function HistoryTab(p: HistoryTabProps) {
  const {
    wallet,
    historyItems,
    historyLoading,
    historyPager,
    fmt,
    userEmail,
    userFullName,
  } = p;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 lg:gap-12">
      <div className="lg:col-span-2 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-text-primary">Recent transactions</h2>
          <button
            type="button"
            onClick={() => {
              if (historyItems.length === 0) { toast.error('No transactions to export'); return; }
              void downloadWalletStatementPdf(
                historyItems.map((it) => ({
                  type: it.type, method: it.method, amount: it.amount,
                  currency: it.currency, status: it.status, created_at: it.created_at,
                })),
                {
                  accountName: userFullName || undefined,
                  accountEmail: userEmail || undefined,
                  currency: wallet?.currency || 'USD',
                  totalDeposited: wallet?.total_deposited,
                  totalWithdrawn: wallet?.total_withdrawn,
                  currentBalance: wallet?.balance,
                },
              );
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border-primary bg-bg-card text-xs font-medium text-text-primary transition hover:bg-[#F9FAFB] shrink-0"
          >
            <FileText size={14} className="text-text-tertiary" /> Statement PDF
          </button>
        </div>
        <div className="overflow-x-auto rounded-xl border border-border-primary bg-bg-card">
          <div className="grid min-w-[560px] grid-cols-[1fr_1.2fr_1fr_1.4fr_1fr] text-xs font-semibold uppercase tracking-wide text-text-tertiary bg-[#F9FAFB] px-4 py-3 border-b border-border-primary">
            <span>Type</span>
            <span>Method</span>
            <span className="text-right">Amount</span>
            <span className="text-right">Date</span>
            <span className="text-right">Status</span>
          </div>
          {historyLoading ? (
            <div className="px-4 py-10 text-center text-sm text-text-tertiary">Loading…</div>
          ) : historyItems.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-text-tertiary">No transactions yet.</div>
          ) : (
            historyPager.items.map((it) => {
              const t = (it.type || '').toLowerCase();
              const status = (it.status || '').toLowerCase();
              const statusClass =
                status === 'completed' || status === 'approved'
                  ? 'text-emerald-600 bg-emerald-50'
                  : status === 'pending'
                    ? 'text-amber-600 bg-amber-50'
                    : status === 'failed' || status === 'rejected' || status === 'cancelled'
                      ? 'text-red-600 bg-red-50'
                      : 'text-text-tertiary bg-bg-input';
              return (
                <div
                  key={`${it.id}-${it.type}`}
                  className="grid min-w-[560px] grid-cols-[1fr_1.2fr_1fr_1.4fr_1fr] items-center px-4 py-3 text-sm border-b border-[#F0F0F0] last:border-b-0"
                >
                  <div className="font-medium text-text-primary capitalize truncate">{t || 'transaction'}</div>
                  <div className="text-text-tertiary truncate">{prettyMethod(it.method)}</div>
                  <div className="font-mono tabular-nums text-right text-text-primary">
                    {formatCurrency(Number(it.amount) || 0, it.currency || wallet?.currency || 'USD')}
                  </div>
                  <div className="text-right text-text-tertiary text-xs tabular-nums">{fmtHistoryDate(it.created_at)}</div>
                  <div className="flex justify-end">
                    <span className={clsx('rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize', statusClass)}>
                      {status || 'unknown'}
                    </span>
                  </div>
                </div>
              );
            })
          )}
          {historyItems.length > 0 && (
            <div className="px-4 pb-3"><Pagination {...historyPager.props} itemLabel="transactions" /></div>
          )}
        </div>
      </div>

      {/* Right — info card */}
      <div className="space-y-4">
        <div className="rounded-2xl border border-border-primary bg-bg-card p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-9 h-9 rounded-lg bg-[#0A0A0A] text-white flex items-center justify-center">
              <HistoryIcon size={16} />
            </div>
            <h3 className="text-sm font-bold text-text-primary">Wallet Snapshot</h3>
          </div>
          <dl className="space-y-2.5 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-text-tertiary">Total deposits</dt>
              <dd className="font-mono tabular-nums font-semibold text-text-primary">
                {fmt(wallet?.total_deposited ?? 0)}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-text-tertiary">Total withdrawals</dt>
              <dd className="font-mono tabular-nums font-semibold text-text-primary">
                {fmt(wallet?.total_withdrawn ?? 0)}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-text-tertiary">Pending withdrawals</dt>
              <dd className="font-mono tabular-nums font-semibold text-text-primary">
                {wallet?.pending_withdrawals ?? 0}
              </dd>
            </div>
          </dl>
        </div>
        <div className="rounded-2xl border border-border-primary bg-bg-card p-5">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-9 h-9 rounded-lg bg-bg-input text-text-tertiary flex items-center justify-center">
              <Hourglass size={16} />
            </div>
            <h3 className="text-sm font-bold text-text-primary">Processing time</h3>
          </div>
          <p className="text-xs text-text-tertiary leading-relaxed">
            Crypto withdrawals are reviewed by finance; most requests are processed within 24 hours.
          </p>
        </div>
      </div>
    </div>
  );
}
