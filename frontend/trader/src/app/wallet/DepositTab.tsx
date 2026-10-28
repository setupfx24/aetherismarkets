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

interface DepositTabProps {
  accountOptionsForFunding: ReadonlyArray<{ id: string; label: string; sublabel?: string }>;
  confirmAmount: string;
  confirmSubmitting: boolean;
  confirmTxId: string;
  confirmingId: string | null;
  cryptoGatewayBusy: boolean;
  depositAccount: LiveAccountRow | null;
  depositAccountId: string | null;
  depositAmount: string;
  depositAmountValid: boolean;
  depositCanContinue: boolean;
  depositMinDeposit: number;
  depositSubmitting: boolean;
  depositTxId: string;
  depositUiSection: 'crypto' | 'local_banking';
  localBankingRequests: WalletListItem[];
  manualBankInfo: ManualBankDetailsResponse | null;
  openCryptoGatewayCheckout: () => void | Promise<void>;
  openRazorpayCheckout: (deposit: WalletListItem) => void | Promise<void>;
  openRazorpayForAwaitingDeposit: (deposit: WalletListItem) => void | Promise<void>;
  rzpCreatingForId: string | null;
  rzpPayAmountByDeposit: Record<string, string>;
  setConfirmAmount: Dispatch<SetStateAction<string>>;
  setConfirmFile: Dispatch<SetStateAction<File | null>>;
  setConfirmTxId: Dispatch<SetStateAction<string>>;
  setConfirmingId: Dispatch<SetStateAction<string | null>>;
  setDepositAccountId: Dispatch<SetStateAction<string | null>>;
  setDepositAmount: Dispatch<SetStateAction<string>>;
  setDepositProofFile: Dispatch<SetStateAction<File | null>>;
  setDepositTxId: Dispatch<SetStateAction<string>>;
  setDepositUiSection: Dispatch<SetStateAction<'crypto' | 'local_banking'>>;
  setRzpPayAmountByDeposit: Dispatch<SetStateAction<Record<string, string>>>;
  submitDeposit: () => void | Promise<void>;
  submitLocalBankingProof: (depositId: string) => void | Promise<void>;
  wallet: WalletData | null;
}

export function DepositTab(p: DepositTabProps) {
  const {
    accountOptionsForFunding,
    confirmAmount,
    confirmSubmitting,
    confirmTxId,
    confirmingId,
    cryptoGatewayBusy,
    depositAccount,
    depositAccountId,
    depositAmount,
    depositAmountValid,
    depositCanContinue,
    depositMinDeposit,
    depositSubmitting,
    depositTxId,
    depositUiSection,
    localBankingRequests,
    manualBankInfo,
    openCryptoGatewayCheckout,
    openRazorpayCheckout,
    openRazorpayForAwaitingDeposit,
    rzpCreatingForId,
    rzpPayAmountByDeposit,
    setConfirmAmount,
    setConfirmFile,
    setConfirmTxId,
    setConfirmingId,
    setDepositAccountId,
    setDepositAmount,
    setDepositProofFile,
    setDepositTxId,
    setDepositUiSection,
    setRzpPayAmountByDeposit,
    submitDeposit,
    submitLocalBankingProof,
    wallet,
  } = p;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 lg:gap-12">
      {/* LEFT — form */}
      <div className="lg:col-span-2 space-y-5">
        {/* Account */}
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-text-primary">Account</label>
          <FundsDropdown
            value={depositAccountId}
            options={accountOptionsForFunding}
            placeholder="Select an account"
            onChange={(id) => {
              setDepositAccountId(id);
              setDepositAmount('');
            }}
            disabled={accountOptionsForFunding.length === 0}
          />
        </div>

        {/* Amount — required for Crypto, optional for Local Banking. LB
            users submit a permission request; the admin sets the final
            Razorpay charge amount at approval time so the user can leave
            this blank or use it as a suggestion. */}
        {(depositUiSection === 'crypto' || depositUiSection === 'local_banking') && (
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-text-primary">
              Amount{depositUiSection === 'local_banking' ? ' (optional)' : ''}
            </label>
            <input
              type="number"
              inputMode="decimal"
              min={depositMinDeposit > 0 ? depositMinDeposit : 0}
              step="0.01"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              placeholder="Enter an amount"
              className={clsx(
                'w-full rounded-xl bg-bg-input px-4 py-3.5 text-sm text-text-primary placeholder:text-text-tertiary outline-none transition-shadow',
                'focus:ring-2 focus:ring-[#E94E1B]/40',
              )}
            />
            {depositAmount && !depositAmountValid && depositMinDeposit > 0 && (
              <p className="text-xs text-red-600">
                Minimum deposit for this account is {formatCurrency(depositMinDeposit, depositAccount?.currency || wallet?.currency || 'USD')}.
              </p>
            )}
            {depositMinDeposit > 0 && depositAmountValid && (
              <p className="text-xs text-text-tertiary">
                Minimum deposit: {formatCurrency(depositMinDeposit, depositAccount?.currency || wallet?.currency || 'USD')}
              </p>
            )}
          </div>
        )}

        {/* Payment method chips: Crypto (admin's QR shown, user pays + uploads
            proof) and Local Banking (request flow, admin sends back link). */}
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-text-primary">Payment method</label>
          <div className="flex gap-2">
            {(
              [
                { id: 'crypto' as const, label: 'Crypto', sub: '' },
                { id: 'local_banking' as const, label: 'Local Banking', sub: 'Request payment link' },
              ]
            ).map((c) => {
              const active = depositUiSection === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setDepositUiSection(c.id)}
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

        {/* Channel-specific extras ------------------------------ */}
        {depositUiSection === 'crypto' ? (
          <>
            {/* Admin's QR / wallet info — same source as the legacy manual
                flow used (per-tier bank/UPI/QR rows the admin maintains). */}
            {manualBankInfo && (
              manualBankInfo.bank_name ||
              manualBankInfo.upi_id ||
              manualBankInfo.qr_code_url ||
              manualBankInfo.wallet_address
            ) && (
              <div className="rounded-xl border border-border-primary bg-bg-card px-4 py-3.5 text-sm text-text-primary space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-text-tertiary">
                  Pay to
                </div>
                {manualBankInfo.qr_code_url && (
                  <img
                    src={manualBankInfo.qr_code_url}
                    alt="Admin payment QR"
                    className="block w-40 h-40 object-contain rounded-lg border border-border-primary bg-bg-card"
                  />
                )}
                <div className="space-y-1 text-xs">
                  {manualBankInfo.bank_name && (
                    <div><span className="text-text-primary font-semibold">Bank:</span> {manualBankInfo.bank_name}</div>
                  )}
                  {manualBankInfo.account_holder && (
                    <div><span className="text-text-primary font-semibold">Holder:</span> {manualBankInfo.account_holder}</div>
                  )}
                  {manualBankInfo.account_number && (
                    <div><span className="text-text-primary font-semibold">A/C:</span> {manualBankInfo.account_number}</div>
                  )}
                  {manualBankInfo.ifsc_code && (
                    <div><span className="text-text-primary font-semibold">IFSC:</span> {manualBankInfo.ifsc_code}</div>
                  )}
                  {manualBankInfo.upi_id && (
                    <div><span className="text-text-primary font-semibold">UPI:</span> {manualBankInfo.upi_id}</div>
                  )}
                </div>
                {manualBankInfo.wallet_address && (
                  <div className="space-y-2 pt-2 border-t border-border-primary">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-text-tertiary">
                      Crypto address
                    </div>
                    {(() => {
                      const addr = manualBankInfo.wallet_address!;
                      const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&margin=2&data=${encodeURIComponent(addr)}`;
                      return (
                        <div className="flex items-start gap-3 rounded-lg border border-border-primary p-2.5 bg-bg-card-nested">
                          <img
                            src={qrSrc}
                            alt="Wallet address QR"
                            className="block w-24 h-24 shrink-0 object-contain rounded bg-bg-card border border-border-primary"
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="text-[11px] font-mono break-all leading-snug text-text-primary">{addr}</div>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(addr);
                                toast.success('Address copied');
                              }}
                              className="text-[11px] font-semibold text-[#E94E1B] hover:underline"
                            >
                              Copy address
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                    <p className="text-[10px] text-text-tertiary leading-snug">
                      Scan the QR or copy the address. After paying, paste your transaction hash below as proof.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Automated crypto checkout via the OxaPay gateway. Opens a
                hosted page where the user picks a coin/network, pays, and
                the OxaPay webhook auto-credits the deposit — no manual
                tx-hash entry required. */}
            <button
              type="button"
              onClick={() => void openCryptoGatewayCheckout()}
              disabled={cryptoGatewayBusy || !(parseFloat(depositAmount) > 0)}
              className="w-full rounded-xl bg-[#0A0A0A] text-white text-sm font-semibold py-3 hover:bg-[#1a1a1a] disabled:opacity-50 disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-2"
            >
              {cryptoGatewayBusy ? 'Opening gateway…' : 'Pay with crypto gateway →'}
            </button>

            {/* Manual proof submission — only show when admin has actually
                configured a bank/UPI/QR/wallet to pay TO. If nothing is
                configured the user has nowhere to send funds manually, so
                hide the tx-hash + proof fields rather than show empty
                inputs that lead to a stuck request. */}
            {manualBankInfo && (
              manualBankInfo.bank_name ||
              manualBankInfo.upi_id ||
              manualBankInfo.qr_code_url ||
              manualBankInfo.wallet_address
            ) && (
              <>
                <p className="text-[11px] text-text-tertiary leading-snug text-center">
                  Or pay manually to the address above and submit your transaction hash below.
                </p>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-text-primary">Transaction reference / tx hash</label>
                  <input
                    type="text"
                    value={depositTxId}
                    onChange={(e) => setDepositTxId(e.target.value)}
                    placeholder="On-chain tx hash, UTR, or transfer reference"
                    className="w-full rounded-xl bg-bg-input px-4 py-3.5 text-sm text-text-primary placeholder:text-text-tertiary outline-none focus:ring-2 focus:ring-[#E94E1B]/40"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-text-primary">Payment proof</label>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={(e) => setDepositProofFile(e.target.files?.[0] ?? null)}
                    className="w-full rounded-xl bg-bg-input px-4 py-3 text-sm text-text-primary file:mr-3 file:rounded-lg file:border-0 file:bg-crx-charcoal file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-crx-charcoal-ink"
                  />
                </div>
              </>
            )}
          </>
        ) : (
          <div className="space-y-2">
            <div className="rounded-xl bg-bg-input px-4 py-3.5 text-sm text-text-primary">
              <p className="leading-relaxed">
                Submit this request and our team will share a payment link (Razorpay, bank transfer, or UPI) with you shortly. Your wallet is credited the USD amount once payment is confirmed.
              </p>
            </div>

            {/* User's existing local-banking requests (admin queue / link). */}
            {localBankingRequests.length > 0 && (
              <div className="rounded-xl border border-border-primary bg-bg-card px-4 py-3.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-text-tertiary mb-2">
                  Your requests
                </div>
                <ul className="space-y-2">
                  {localBankingRequests.slice(0, 5).map((r) => {
                    const status = (r.status || 'pending').toLowerCase();
                    const isApproved = status === 'approved' || status === 'auto_approved';
                    const isRejected = status === 'rejected' || status === 'failed';
                    const hasLink = !!r.payment_link;
                    const proofSubmitted = Number(r.amount || 0) > 0;
                    const isConfirming = confirmingId === r.id;
                    const stage = isApproved
                      ? 'Credited'
                      : isRejected
                        ? 'Rejected'
                        : proofSubmitted
                          ? 'Proof submitted — admin verifying'
                          : hasLink
                            ? 'Payment link ready'
                            : 'Awaiting admin review';
                    return (
                      <li
                        key={r.id}
                        className="rounded-lg bg-bg-input px-3 py-2 text-sm space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-text-primary tabular-nums">
                              {proofSubmitted
                                ? `$${Number(r.amount || 0).toLocaleString()}`
                                : 'Deposit request'}
                            </div>
                            <div className="text-[11px] text-text-tertiary">
                              {r.created_at ? new Date(r.created_at).toLocaleString() : ''} · {stage}
                            </div>
                          </div>
                          {hasLink && !isApproved && !isRejected && !proofSubmitted && (() => {
                            const pl = r.payment_link || '';
                            // Three states:
                            //   razorpay:awaiting → admin approved, user
                            //     enters amount and creates the order
                            //   razorpay:<order_id> → order already created
                            //     (legacy / repeat-open path) — open popup
                            //   anything else → external link admin shared
                            const isRzpAwaiting = pl === 'razorpay:awaiting';
                            const isRzpOrder = pl.startsWith('razorpay:') && !isRzpAwaiting;
                            if (isRzpAwaiting) {
                              return null; // handled by the inline amount form below
                            }
                            return (
                              <div className="flex items-center gap-1.5 shrink-0">
                                {isRzpOrder ? (
                                  <button
                                    type="button"
                                    onClick={() => void openRazorpayCheckout(r)}
                                    className="inline-flex items-center justify-center rounded-lg bg-[#E94E1B] hover:bg-[#C73E11] text-white text-xs font-semibold px-3 py-1.5 transition-colors"
                                  >
                                    Pay with Razorpay
                                  </button>
                                ) : (
                                  <>
                                    <a
                                      href={r.payment_link as string}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center justify-center rounded-lg bg-[#E94E1B] hover:bg-[#C73E11] text-white text-xs font-semibold px-3 py-1.5 transition-colors"
                                    >
                                      Pay now
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmingId(isConfirming ? null : r.id);
                                        setConfirmAmount('');
                                        setConfirmTxId('');
                                        setConfirmFile(null);
                                      }}
                                      className="inline-flex items-center justify-center rounded-lg border border-[#0A0A0A] text-text-primary text-xs font-semibold px-3 py-1.5 hover:bg-[#0A0A0A] hover:text-white transition-colors"
                                    >
                                      {isConfirming ? 'Cancel' : "I've Paid"}
                                    </button>
                                  </>
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Razorpay-awaiting form — admin approved, user enters
                            the amount and we create the Razorpay order on the
                            fly, then open the Checkout popup. */}
                        {r.payment_link === 'razorpay:awaiting' && !isApproved && !isRejected && (
                          <div className="space-y-2 rounded-lg bg-bg-card border border-border-primary p-3">
                            <p className="text-xs text-text-tertiary leading-snug">
                              Your request was approved. Enter how much you want to deposit and pay via Razorpay.
                            </p>
                            <div className="flex items-end gap-2">
                              <div className="flex-1 space-y-1">
                                <label className="text-xs font-medium text-text-primary">Amount (USD)</label>
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  step="0.01"
                                  min="1"
                                  value={rzpPayAmountByDeposit[r.id] || ''}
                                  onChange={(e) =>
                                    setRzpPayAmountByDeposit((prev) => ({ ...prev, [r.id]: e.target.value }))
                                  }
                                  placeholder="e.g. 100"
                                  className="w-full rounded-lg bg-bg-input px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#E94E1B]/40"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => void openRazorpayForAwaitingDeposit(r)}
                                disabled={
                                  rzpCreatingForId === r.id ||
                                  !(parseFloat(rzpPayAmountByDeposit[r.id] || '0') > 0)
                                }
                                className="inline-flex items-center justify-center rounded-lg bg-[#E94E1B] hover:bg-[#C73E11] text-white text-xs font-semibold px-4 py-2.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {rzpCreatingForId === r.id ? 'Opening…' : 'Pay with Razorpay'}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Inline "I've Paid" form — collapses back when closed. */}
                        {isConfirming && (
                          <div className="space-y-2 rounded-lg bg-bg-card border border-border-primary p-3">
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-text-primary">Amount paid (USD)</label>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                value={confirmAmount}
                                onChange={(e) => setConfirmAmount(e.target.value)}
                                placeholder="e.g. 100"
                                className="w-full rounded-lg bg-bg-input px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#E94E1B]/40"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-text-primary">UTR / UPI reference</label>
                              <input
                                type="text"
                                value={confirmTxId}
                                onChange={(e) => setConfirmTxId(e.target.value)}
                                placeholder="Transaction reference from your bank / UPI app"
                                className="w-full rounded-lg bg-bg-input px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#E94E1B]/40"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-text-primary">Payment proof (screenshot / PDF)</label>
                              <input
                                type="file"
                                accept="image/*,application/pdf"
                                onChange={(e) => setConfirmFile(e.target.files?.[0] ?? null)}
                                className="w-full rounded-lg bg-bg-input px-3 py-2 text-xs file:mr-3 file:rounded file:border-0 file:bg-crx-charcoal file:px-3 file:py-1 file:text-xs file:font-semibold file:text-crx-charcoal-ink"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => void submitLocalBankingProof(r.id)}
                              disabled={confirmSubmitting}
                              className="w-full rounded-lg bg-[#E94E1B] hover:bg-[#C73E11] disabled:opacity-60 text-white text-sm font-semibold py-2 transition-colors"
                            >
                              {confirmSubmitting ? 'Submitting…' : 'Submit proof'}
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Continue */}
        <ContinueButton
          disabled={!depositCanContinue}
          busy={depositSubmitting}
          onClick={() => void submitDeposit()}
          label={depositUiSection === 'local_banking' ? 'Send Request' : 'Continue'}
        />
      </div>

      {/* RIGHT — stepper */}
      <Stepper
        steps={[
          {
            icon: <WalletIcon size={16} />,
            title: 'Deposit Funds',
            description:
              'Start by depositing the desired amount into your account to initiate the process.',
            state: 'current',
          },
          {
            icon: <CreditCard size={16} />,
            title: 'Select Deposit Method',
            description:
              'Choose the most convenient payment method from the available options for your deposit.',
            state: 'upcoming',
          },
        ]}
      />
    </div>
  );
}
