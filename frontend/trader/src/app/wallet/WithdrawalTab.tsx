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

interface WithdrawalTabProps {
  accountOptionsForFunding: ReadonlyArray<{ id: string; label: string; sublabel?: string }>;
  fmt: (n: number) => string;
  kycApproved: boolean;
  linkedWalletAddress: string;
  liveAccounts: LiveAccountRow[];
  manualWithdrawNotes: string;
  manualWithdrawUpi: string;
  router: ReturnType<typeof useRouter>;
  setManualWithdrawNotes: Dispatch<SetStateAction<string>>;
  setManualWithdrawQrFile: Dispatch<SetStateAction<File | null>>;
  setManualWithdrawUpi: Dispatch<SetStateAction<string>>;
  setWithdrawAccountId: Dispatch<SetStateAction<string | null>>;
  setWithdrawAmount: Dispatch<SetStateAction<string>>;
  setWithdrawCryptoAddress: Dispatch<SetStateAction<string>>;
  setWithdrawNetwork: Dispatch<SetStateAction<'tron' | 'bsc' | 'eth'>>;
  setWithdrawUiSection: Dispatch<SetStateAction<'crypto' | 'bank'>>;
  submitWithdraw: (stepUpChallengeId?: string) => void | Promise<void>;
  wallet: WalletData | null;
  withdrawAccountId: string | null;
  withdrawActiveNetwork: (typeof WITHDRAW_NETWORK_OPTIONS)[number];
  withdrawAddrTrimmed: string;
  withdrawAddrValid: boolean;
  withdrawAmount: string;
  withdrawAmountNumber: number;
  withdrawCanContinue: boolean;
  withdrawCryptoAddress: string;
  withdrawNetwork: 'tron' | 'bsc' | 'eth';
  withdrawSubmitting: boolean;
  withdrawUiSection: 'crypto' | 'bank';
}

export function WithdrawalTab(p: WithdrawalTabProps) {
  const {
    accountOptionsForFunding,
    fmt,
    kycApproved,
    linkedWalletAddress,
    liveAccounts,
    manualWithdrawNotes,
    manualWithdrawUpi,
    router,
    setManualWithdrawNotes,
    setManualWithdrawQrFile,
    setManualWithdrawUpi,
    setWithdrawAccountId,
    setWithdrawAmount,
    setWithdrawCryptoAddress,
    setWithdrawNetwork,
    setWithdrawUiSection,
    submitWithdraw,
    wallet,
    withdrawAccountId,
    withdrawActiveNetwork,
    withdrawAddrTrimmed,
    withdrawAddrValid,
    withdrawAmount,
    withdrawAmountNumber,
    withdrawCanContinue,
    withdrawCryptoAddress,
    withdrawNetwork,
    withdrawSubmitting,
    withdrawUiSection,
  } = p;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 lg:gap-12">
      <div className="lg:col-span-2 space-y-5">
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-text-primary">Account</label>
          <FundsDropdown
            value={withdrawAccountId}
            options={accountOptionsForFunding}
            placeholder="Select an account"
            onChange={(id) => {
              setWithdrawAccountId(id);
              setWithdrawAmount('');
            }}
            disabled={accountOptionsForFunding.length === 0}
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-text-primary">Amount</label>
            <button
              type="button"
              onClick={() => {
                const acc = liveAccounts.find((a) => a.id === withdrawAccountId);
                const bal = Number(acc?.balance ?? wallet?.main_wallet_balance ?? 0);
                setWithdrawAmount(String(Math.max(0, bal)));
              }}
              className="text-xs font-bold text-text-primary hover:underline"
            >
              Max
            </button>
          </div>
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            value={withdrawAmount}
            onChange={(e) => setWithdrawAmount(e.target.value)}
            placeholder="Enter an amount"
            className="w-full rounded-xl bg-bg-input px-4 py-3.5 text-sm text-text-primary placeholder:text-text-tertiary outline-none focus:ring-2 focus:ring-[#E94E1B]/40"
          />
        </div>

        {/* Withdrawals are the platform's one hard KYC gate — warn before
            the user fills in the whole form. The backend enforces this
            regardless (403 KYC_REQUIRED on submit). */}
        {!kycApproved && (
          <div className="rounded-xl border border-[#E94E1B]/40 bg-[#FCE6DD] px-4 py-3 text-sm text-text-primary flex flex-wrap items-center justify-between gap-3">
            <span className="leading-relaxed">
              Withdrawals require <span className="font-semibold">verified KYC</span>. Your KYC status is checked when you submit a request.
            </span>
            <button
              type="button"
              onClick={() => router.push('/kyc')}
              className="shrink-0 inline-flex items-center justify-center rounded-lg bg-[#E94E1B] hover:bg-[#C73E11] text-white text-xs font-semibold px-3 py-1.5 transition-colors"
            >
              Complete KYC
            </button>
          </div>
        )}

        {/* Payment-method chips */}
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-text-primary">Payout method</label>
          <div className="flex gap-2">
            {(
              [
                { id: 'crypto' as const, label: 'Crypto', sub: 'USDT on-chain' },
                { id: 'bank' as const, label: 'Bank / UPI', sub: 'Manual payout' },
              ]
            ).map((c) => {
              const active = withdrawUiSection === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setWithdrawUiSection(c.id)}
                  className={clsx(
                    'flex-1 rounded-xl border px-4 py-3 text-left transition-colors',
                    active
                      ? 'border-[#0A0A0A] bg-bg-card'
                      : 'border-transparent bg-bg-input hover:border-border-primary',
                  )}
                >
                  <div className="text-sm font-semibold text-text-primary">{c.label}</div>
                  {c.sub && <div className="text-xs text-text-tertiary mt-0.5">{c.sub}</div>}
                </button>
              );
            })}
          </div>
        </div>

        {withdrawUiSection === 'crypto' ? (
          <>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-text-primary">USDT Network</label>
              <div className="grid grid-cols-3 gap-2">
                {WITHDRAW_NETWORK_OPTIONS.map((opt) => {
                  const active = opt.network === withdrawNetwork;
                  return (
                    <button
                      key={opt.network}
                      type="button"
                      onClick={() => setWithdrawNetwork(opt.network)}
                      className={clsx(
                        'rounded-xl border px-3 py-2.5 text-left text-xs transition-colors',
                        active
                          ? 'border-[#0A0A0A] bg-bg-card'
                          : 'border-transparent bg-bg-input hover:border-border-primary',
                      )}
                    >
                      <div className="font-semibold text-text-primary">{opt.label}</div>
                      <div className="text-[11px] text-text-tertiary mt-0.5">{opt.sub}</div>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-sm font-medium text-text-primary">Your {withdrawActiveNetwork.label} address</label>
                {linkedWalletAddress && withdrawActiveNetwork.addressRegex.test(linkedWalletAddress) && (
                  <button
                    type="button"
                    onClick={() => setWithdrawCryptoAddress(linkedWalletAddress)}
                    className="text-xs font-bold text-text-primary hover:underline"
                  >
                    Use linked wallet
                  </button>
                )}
              </div>
              <input
                type="text"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                value={withdrawCryptoAddress}
                onChange={(e) => setWithdrawCryptoAddress(e.target.value)}
                placeholder={withdrawActiveNetwork.addressHint}
                className={clsx(
                  'w-full rounded-xl bg-bg-input px-4 py-3.5 text-sm font-mono text-text-primary placeholder:text-text-tertiary outline-none break-all',
                  withdrawAddrTrimmed && !withdrawAddrValid
                    ? 'ring-2 ring-red-500/60'
                    : 'focus:ring-2 focus:ring-[#E94E1B]/40',
                )}
              />
              <p className="text-xs text-text-tertiary leading-relaxed">
                {withdrawAddrTrimmed && !withdrawAddrValid
                  ? `That doesn't look like a valid ${withdrawActiveNetwork.label} address.`
                  : `Double-check the address — payouts on the wrong network can't be recovered. Processing time: up to 24h.`}
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-text-primary">UPI ID</label>
              <input
                type="text"
                value={manualWithdrawUpi}
                onChange={(e) => setManualWithdrawUpi(e.target.value)}
                placeholder="yourname@upi"
                className="w-full rounded-xl bg-bg-input px-4 py-3.5 text-sm text-text-primary placeholder:text-text-tertiary outline-none focus:ring-2 focus:ring-[#E94E1B]/40"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-text-primary">QR code (optional)</label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setManualWithdrawQrFile(e.target.files?.[0] ?? null)}
                className="w-full rounded-xl bg-bg-input px-4 py-3 text-sm text-text-primary file:mr-3 file:rounded-lg file:border-0 file:bg-crx-charcoal file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-crx-charcoal-ink"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-text-primary">Notes (optional)</label>
              <input
                type="text"
                value={manualWithdrawNotes}
                onChange={(e) => setManualWithdrawNotes(e.target.value)}
                placeholder="Any context for finance"
                className="w-full rounded-xl bg-bg-input px-4 py-3.5 text-sm text-text-primary placeholder:text-text-tertiary outline-none focus:ring-2 focus:ring-[#E94E1B]/40"
              />
            </div>
          </>
        )}

        <ContinueButton
          disabled={!withdrawCanContinue}
          busy={withdrawSubmitting}
          onClick={() => void submitWithdraw()}
          label={
            withdrawAmount
              ? `Continue — ${fmt(withdrawAmountNumber || 0)}`
              : 'Continue'
          }
        />
      </div>

      <Stepper
        steps={[
          {
            icon: <ArrowUpFromLine size={16} />,
            title: 'Withdrawal Request',
            description: 'Enter the amount and payout destination, then submit your request for review.',
            state: 'current',
          },
          {
            icon: <CheckCircle2 size={16} />,
            title: 'Funds Released',
            description: 'Finance approves the request and your funds are released to the chosen destination.',
            state: 'upcoming',
          },
        ]}
      />
    </div>
  );
}
