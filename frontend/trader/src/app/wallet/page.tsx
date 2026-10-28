'use client';

import { useState, useEffect, useCallback, useRef, useMemo, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import DashboardShell from '@/components/layout/DashboardShell';
import DemoLockGate from '@/components/demo/DemoLockGate';
import { formatCurrency } from '@/lib/formatters';
import { useAuthStore } from '@/stores/authStore';
import api, { getApiBase } from '@/lib/api/client';
// Automated deposits go through Razorpay Checkout (cards / UPI / netbanking).
// The user enters a USD amount; the backend converts USD→INR at the live
// mid-market rate, creates a Razorpay order, and we open the Razorpay
// Checkout popup (checkout.js). On success the handler posts the signature
// to /wallet/deposit/razorpay/verify which credits the USD amount.
import {
  Wallet as WalletIcon,
  CreditCard,
  ArrowUpFromLine,
  ArrowLeftRight,
  History as HistoryIcon,
  ChevronDown,
  RefreshCcw,
  CheckCircle2,
  Hourglass,
  FileText,
} from 'lucide-react';
import { downloadWalletStatementPdf } from '@/lib/pdf/walletStatementPdf';
import Pagination, { usePagination } from '@/components/ui/Pagination';
import StepUpDialog, { isStepUpError } from '@/components/security/StepUpDialog';
import { usePlatformStatusStore } from '@/stores/platformStatusStore';

// Razorpay popup integration removed — local-banking flow replaces it.
// Admin can still attach Razorpay payment-links per request from the
// admin panel; those open in a new tab when the user clicks them, no
// in-app SDK / checkout.js needed.


import {
  AccountItem, LiveAccountRow, WalletData, WalletSummaryResponse, WalletListItem,
  ManualBankDetailsResponse, FundingChannel, FundsTab,
  prettyMethod, fmtHistoryDate,
  DEMO_FUNDING_MSG, WITHDRAW_NETWORK_OPTIONS, MAIN_WALLET_OPTION_ID,
} from './_shared';
import { FundsDropdown, ContinueButton, Stepper } from './_components';
import { DepositTab } from './DepositTab';
import { WithdrawalTab } from './WithdrawalTab';
import { TransferTab } from './TransferTab';
import { HistoryTab } from './HistoryTab';
import { useWalletData } from './hooks/useWalletData';
import { useWalletHistory } from './hooks/useWalletHistory';
import { useTransfer } from './hooks/useTransfer';


function WalletPageContent() {
  const isDemo = useAuthStore((s) => s.user?.is_demo);
  // Wallet-integration purged: the SIWE link flow that populated this
  // field is gone, so `user.wallet_address` is always undefined now.
  const linkedWalletAddress = useAuthStore((s) => s.user?.wallet_address || '');
  // Prefill the Razorpay Checkout email field.
  const userEmail = useAuthStore((s) => s.user?.email || '');
  const userFullName = useAuthStore((s) => [s.user?.first_name, s.user?.last_name].filter(Boolean).join(' '));
  // KYC status — used for the inline notice in the withdraw panel. The
  // authoritative check happens server-side when a withdrawal is created
  // (403 KYC_REQUIRED); deposits and trading run without KYC.
  const kycStatus = useAuthStore((s) => (s.user?.kyc_status || '').toLowerCase());
  const kycApproved = kycStatus === 'approved' || kycStatus === 'verified';
  const router = useRouter();
  const searchParams = useSearchParams();
  const accountFromUrl = searchParams.get('account');
  const withdrawDeepLinkHandled = useRef(false);

  const {
    wallet, liveAccounts, demoFundingBlocked, loading, refreshing, loadError,
    fetchData, fmt,
  } = useWalletData(accountFromUrl);


  /** Top-level Vantage-style tab bar. */
  const [tab, setTab] = useState<FundsTab>('deposit');

  // Internal "fund target" preference — kept for backwards-compat with the
  // submit handlers (they branch on this for wallet-bound users).
  const [fundTargetPreference, setFundTargetPreference] = useState<'main' | 'wallet'>('main');

  // Channel chips ("Crypto" / "Bank/UPI") sit just below the voucher on
  // the Deposit and Withdrawal forms — kept inline (instead of moved into a
  // follow-up modal) so we don't have to surgically rewrite the submit
  // handlers' channel branching.
  // Deposit channels:
  //   - 'crypto'        = admin-set QR / wallet info shown, user pays externally
  //                       and uploads proof (the legacy manual flow's UI).
  //   - 'local_banking' = NEW: user submits a request, admin reviews KYC and
  //                       sends a payment link out of band. No upfront proof,
  //                       no upfront link — admin pushes it later.
  // The Razorpay-checkout popup that previously sat on 'crypto' is gone;
  // admin can still generate per-user Razorpay payment links and attach them
  // through the local-banking flow.
  const [depositUiSection, setDepositUiSection] = useState<'crypto' | 'local_banking'>('crypto');
  const [withdrawUiSection, setWithdrawUiSection] = useState<'crypto' | 'bank'>('crypto');
  const [depositAmount, setDepositAmount] = useState('');
  const [depositAccountId, setDepositAccountId] = useState<string | null>(null);
  const [depositTxId, setDepositTxId] = useState('');
  const [depositProofFile, setDepositProofFile] = useState<File | null>(null);
  const [cryptoGatewayBusy, setCryptoGatewayBusy] = useState(false);
  // Per-deposit amount inputs for the "Razorpay awaiting" row — keyed
  // by deposit id so multiple pending approvals don't overwrite each
  // other while the user is filling them in.
  const [rzpPayAmountByDeposit, setRzpPayAmountByDeposit] = useState<Record<string, string>>({});
  const [rzpCreatingForId, setRzpCreatingForId] = useState<string | null>(null);

  /** Open the OxaPay hosted crypto checkout for the entered amount. The
   *  backend creates a Deposit row + an OxaPay payment and returns the
   *  hosted payment_url; we redirect the user there. OxaPay's webhook
   *  flips the deposit to "approved" on payment confirmation. */
  const openCryptoGatewayCheckout = async () => {
    const amt = parseFloat(depositAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Enter a deposit amount first');
      return;
    }
    setCryptoGatewayBusy(true);
    try {
      const res = await api.post<{ payment_url?: string; id?: string }>(
        '/wallet/deposit',
        {
          amount: amt,
          method: 'oxapay',
          account_id: depositAccountId === MAIN_WALLET_OPTION_ID ? undefined : depositAccountId,
        },
      );
      if (res?.payment_url) {
        window.open(res.payment_url, '_blank', 'noopener');
        toast.success('Gateway opened — complete the payment in the new tab');
      } else {
        toast.error('Gateway did not return a payment link');
      }
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not open the gateway');
    } finally {
      setCryptoGatewayBusy(false);
    }
  };
  const [manualBankInfo, setManualBankInfo] = useState<ManualBankDetailsResponse | null>(null);
  const [depositSubmitting, setDepositSubmitting] = useState(false);

  const [withdrawChannel, setWithdrawChannel] = useState<FundingChannel>('crypto');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawAccountId, setWithdrawAccountId] = useState<string | null>(null);
  const [withdrawNetwork, setWithdrawNetwork] = useState<'tron' | 'bsc' | 'eth'>('tron');
  const [withdrawCryptoAddress, setWithdrawCryptoAddress] = useState('');
  const [manualWithdrawUpi, setManualWithdrawUpi] = useState('');
  const [manualWithdrawNotes, setManualWithdrawNotes] = useState('');
  const [manualWithdrawQrFile, setManualWithdrawQrFile] = useState<File | null>(null);
  const [withdrawSubmitting, setWithdrawSubmitting] = useState(false);
  // D3 withdrawal step-up: when the server flag is on, every withdrawal is
  // preceded by a verified single-use challenge (TOTP or email OTP) whose id
  // travels with the request as `step_up_challenge_id`.
  const withdrawalStepUpRequired = usePlatformStatusStore((s) => s.withdrawal_step_up_required);
  const [withdrawStepUpOpen, setWithdrawStepUpOpen] = useState(false);

  // Transfer-between-accounts form (replaces the old card-level "balanceTransfer"
  // modal). Source / destination can be the synthetic main wallet (id =
  // MAIN_WALLET_OPTION_ID) or a real trading-account id.
  const {
    transferSourceId, setTransferSourceId, transferDestinationId, setTransferDestinationId,
    transferAmount, setTransferAmount, transferSubmitting, submitTransfer, transferCanContinue,
  } = useTransfer({ wallet, liveAccounts, accountFromUrl, demoFundingBlocked, fetchData });

  // Local-banking pending requests shown inline on the Deposit tab — gives
  // the user a place to find the admin-issued payment link once it's been
  // attached. Refreshed on tab change + after submitting a new request.
  const [localBankingRequests, setLocalBankingRequests] = useState<WalletListItem[]>([]);
  // "I've Paid" inline confirmation: which request's form is open, and the
  // form fields. Kept local so multiple requests can have their own state
  // without an awkward outer modal.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [confirmAmount, setConfirmAmount] = useState('');
  const [confirmTxId, setConfirmTxId] = useState('');
  const [confirmFile, setConfirmFile] = useState<File | null>(null);
  const [confirmSubmitting, setConfirmSubmitting] = useState(false);

  // History tab — recent ledger items rendered as a compact table.
  const { historyItems, historyLoading, historyPager } = useWalletHistory(tab);



  // Withdraw still uses the legacy `crypto / manual` FundingChannel; deposit
  // branches directly on depositUiSection now (no more depositChannel).

  useEffect(() => {
    setWithdrawChannel(withdrawUiSection === 'crypto' ? 'crypto' : 'manual');
  }, [withdrawUiSection]);

  // Default the deposit / withdrawal account picker to the first live row
  // (or the wallet-bound account if migrated) once accounts are loaded.
  useEffect(() => {
    // Non-migrated users always fund via the main wallet — default both
    // pickers to it (works even when they have no live trading account yet).
    if (!wallet?.wallet_account) {
      setDepositAccountId(MAIN_WALLET_OPTION_ID);
      setWithdrawAccountId(MAIN_WALLET_OPTION_ID);
      return;
    }
    if (liveAccounts.length === 0) return;
    const defaultId = wallet.wallet_account.id ?? liveAccounts[0]?.id ?? null;
    setDepositAccountId((cur) => cur && liveAccounts.some((a) => a.id === cur) ? cur : defaultId);
    setWithdrawAccountId((cur) => cur && liveAccounts.some((a) => a.id === cur) ? cur : defaultId);
  }, [liveAccounts, wallet?.wallet_account?.id]);


  // Sync fundTargetPreference from the picked deposit/withdraw account so
  // the legacy submit handlers continue to tag the request correctly.
  useEffect(() => {
    if (!wallet?.wallet_account) return;
    if (tab === 'deposit') {
      setFundTargetPreference(depositAccountId === wallet.wallet_account.id ? 'wallet' : 'main');
    } else if (tab === 'withdrawal') {
      setFundTargetPreference(withdrawAccountId === wallet.wallet_account.id ? 'wallet' : 'main');
    }
  }, [tab, depositAccountId, withdrawAccountId, wallet?.wallet_account]);

  const loadManualBankDetails = useCallback(async () => {
    try {
      const amt = parseFloat(depositAmount);
      const body =
        !Number.isNaN(amt) && amt > 0 ? { amount: amt } : {};
      const d = await api.post<ManualBankDetailsResponse>('/wallet/deposit/bank-details', body);
      setManualBankInfo(d && Object.keys(d).length > 0 ? d : null);
    } catch {
      setManualBankInfo(null);
    }
  }, [depositAmount]);

  // Preload admin's deposit QR / bank details whenever the user lands on
  // the Crypto chip — that's where we render them (the legacy manual flow
  // populated the same fields).
  useEffect(() => {
    if (tab !== 'deposit' || depositUiSection !== 'crypto') return;
    void loadManualBankDetails();
  }, [tab, depositUiSection, loadManualBankDetails]);

  // Pull recent deposits and pick out the local-banking ones so they can
  // surface inline on the Local Banking chip. Stays cheap — the deposits
  // list is small and already used by /history.
  /** Create the Razorpay order for a "razorpay:awaiting" deposit then
   *  open the checkout popup. Two-step because the order is created
   *  lazily with the user's chosen amount. */
  const openRazorpayForAwaitingDeposit = useCallback(async (deposit: WalletListItem) => {
    const raw = rzpPayAmountByDeposit[deposit.id] || '';
    const amt = parseFloat(raw);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Enter a valid amount');
      return;
    }
    setRzpCreatingForId(deposit.id);
    let order: { order_id: string; key_id: string; amount_inr: number } | null = null;
    try {
      order = await api.post<{ order_id: string; key_id: string; amount_inr: number }>(
        `/wallet/deposit/${deposit.id}/razorpay-order`,
        { amount: amt },
      );
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not create Razorpay order');
      setRzpCreatingForId(null);
      return;
    }

    const SCRIPT_ID = 'razorpay-checkout';
    const ensureSdk = () =>
      new Promise<void>((resolve, reject) => {
        if (typeof window === 'undefined') return reject(new Error('no window'));
        const w = window as unknown as { Razorpay?: unknown };
        if (w.Razorpay) return resolve();
        const existing = document.getElementById(SCRIPT_ID);
        if (existing) {
          existing.addEventListener('load', () => resolve());
          existing.addEventListener('error', () => reject(new Error('Failed to load Razorpay')));
          return;
        }
        const s = document.createElement('script');
        s.id = SCRIPT_ID;
        s.src = 'https://checkout.razorpay.com/v1/checkout.js';
        s.onload = () => resolve();
        s.onerror = () => reject(new Error('Failed to load Razorpay'));
        document.body.appendChild(s);
      });
    try {
      await ensureSdk();
    } catch {
      toast.error('Could not load Razorpay');
      setRzpCreatingForId(null);
      return;
    }

    type RazorpayCtor = new (opts: Record<string, unknown>) => { open: () => void };
    const w = window as unknown as { Razorpay: RazorpayCtor };
    const rzp = new w.Razorpay({
      key: order.key_id,
      order_id: order.order_id,
      amount: Math.round(order.amount_inr * 100),
      currency: 'INR',
      name: 'SwissCresta',
      description: `Deposit ${deposit.id.slice(0, 8)}`,
      theme: { color: '#E94E1B' },
      handler: async (resp: Record<string, string>) => {
        try {
          await api.post('/wallet/deposit/razorpay/verify', {
            razorpay_order_id: resp.razorpay_order_id,
            razorpay_payment_id: resp.razorpay_payment_id,
            razorpay_signature: resp.razorpay_signature,
          });
          toast.success('Payment received — wallet credited');
          void loadLocalBankingRequests();
        } catch (e: unknown) {
          toast.error(e instanceof Error ? e.message : 'Verification failed');
        }
      },
    });
    rzp.open();
    setRzpCreatingForId(null);
  }, [rzpPayAmountByDeposit]);

  /** Open the Razorpay Checkout popup for an approved local-banking
   *  deposit. The order is already created server-side (deposit's
   *  transaction_id holds the order_id, payment_link holds the sentinel),
   *  so we only need to fetch the publishable key + locked amount and
   *  launch checkout.js. On success we re-poll the deposits list — the
   *  webhook will flip the row to "approved" once Razorpay confirms. */
  const openRazorpayCheckout = useCallback(async (deposit: WalletListItem) => {
    const orderId = deposit.transaction_id;
    if (!orderId) {
      toast.error('No Razorpay order on this deposit yet');
      return;
    }
    // Fetch the publishable key + INR amount for THIS order so we don't
    // hardcode the conversion math on the client.
    let keyId: string | undefined;
    let amountInr: number | undefined;
    try {
      const meta = await api.get<{ key_id?: string; amount_inr?: number; currency?: string }>(
        `/wallet/deposit/razorpay/${orderId}/meta`,
      );
      keyId = meta?.key_id;
      amountInr = meta?.amount_inr;
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not load payment details');
      return;
    }
    if (!keyId) {
      toast.error('Razorpay is not configured');
      return;
    }

    // Lazy-load the Checkout SDK exactly once.
    const SCRIPT_ID = 'razorpay-checkout';
    const ensureSdk = () =>
      new Promise<void>((resolve, reject) => {
        if (typeof window === 'undefined') return reject(new Error('no window'));
        const w = window as unknown as { Razorpay?: unknown };
        if (w.Razorpay) return resolve();
        if (document.getElementById(SCRIPT_ID)) {
          document.getElementById(SCRIPT_ID)!.addEventListener('load', () => resolve());
          document.getElementById(SCRIPT_ID)!.addEventListener('error', () =>
            reject(new Error('Failed to load Razorpay')),
          );
          return;
        }
        const s = document.createElement('script');
        s.id = SCRIPT_ID;
        s.src = 'https://checkout.razorpay.com/v1/checkout.js';
        s.onload = () => resolve();
        s.onerror = () => reject(new Error('Failed to load Razorpay'));
        document.body.appendChild(s);
      });

    try {
      await ensureSdk();
    } catch {
      toast.error('Could not load Razorpay');
      return;
    }

    type RazorpayCtor = new (opts: Record<string, unknown>) => { open: () => void };
    const w = window as unknown as { Razorpay: RazorpayCtor };

    const rzp = new w.Razorpay({
      key: keyId,
      order_id: orderId,
      amount: amountInr ? Math.round(amountInr * 100) : undefined,
      currency: 'INR',
      name: 'SwissCresta',
      description: `Deposit ${deposit.id.slice(0, 8)}`,
      prefill: {},
      theme: { color: '#E94E1B' },
      handler: async (resp: Record<string, string>) => {
        // Verify the signature server-side so the row credits via the
        // same locked path the webhook uses. Webhook will also catch
        // this independently — double-credit is prevented by the
        // (payment_id, "captured") dedup row in webhook_events.
        try {
          await api.post('/wallet/deposit/razorpay/verify', {
            razorpay_order_id: resp.razorpay_order_id,
            razorpay_payment_id: resp.razorpay_payment_id,
            razorpay_signature: resp.razorpay_signature,
          });
          toast.success('Payment received — wallet credited');
          void loadLocalBankingRequests();
        } catch (e: unknown) {
          toast.error(e instanceof Error ? e.message : 'Verification failed');
        }
      },
      modal: {
        ondismiss: () => {
          // No-op — user can re-open the popup from the same row.
        },
      },
    });
    rzp.open();
  }, []);

  const loadLocalBankingRequests = useCallback(async () => {
    try {
      const res = await api.get<{ items?: WalletListItem[] }>('/wallet/deposits');
      const items = res?.items ?? [];
      // local_banking is the new method for the LB flow. When admin
      // chooses "Approve & Razorpay" the row gets flipped to method=
      // razorpay with a payment_link of "razorpay:<order_id>" — we
      // still want to surface those here so the user can find their
      // pending Razorpay payment in the same place.
      const local = items.filter((d) => {
        const m = (d.method || '').toLowerCase();
        if (m === 'local_banking') return true;
        return m === 'razorpay' && (d.payment_link || '').startsWith('razorpay:');
      });
      setLocalBankingRequests(local);
    } catch {
      setLocalBankingRequests([]);
    }
  }, []);

  useEffect(() => {
    if (tab !== 'deposit' || depositUiSection !== 'local_banking') return;
    void loadLocalBankingRequests();
  }, [tab, depositUiSection, loadLocalBankingRequests]);

  /** Open withdraw via ?action=withdraw deep link. */
  useEffect(() => {
    if (loading || withdrawDeepLinkHandled.current) return;
    const act = searchParams.get('action');
    if (!act) return;
    if (act.toLowerCase() === 'withdraw') {
      if (demoFundingBlocked) {
        withdrawDeepLinkHandled.current = true;
        toast.error(DEMO_FUNDING_MSG);
        const next = new URLSearchParams(searchParams.toString());
        next.delete('action');
        const qs = next.toString();
        router.replace(qs ? `/wallet?${qs}` : '/wallet', { scroll: false });
        return;
      }
      withdrawDeepLinkHandled.current = true;
      setTab('withdrawal');
      setWithdrawUiSection('crypto');
      setWithdrawAmount('');
      setWithdrawCryptoAddress('');
      setManualWithdrawUpi('');
      setManualWithdrawNotes('');
      setManualWithdrawQrFile(null);
    } else if (act.toLowerCase() === 'deposit') {
      withdrawDeepLinkHandled.current = true;
      setTab('deposit');
    }
    const next = new URLSearchParams(searchParams.toString());
    next.delete('action');
    const qs = next.toString();
    router.replace(qs ? `/wallet?${qs}` : '/wallet', { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open once when deep-linked
  }, [loading, searchParams, router, demoFundingBlocked]);

  /** Open a specific tab via ?tab=history|transfer|withdrawal|deposit.
   *  Used by the consolidated transaction history (/transactions now
   *  redirects here with ?tab=history) and the account-card "Transfer
   *  funds" action (?tab=transfer). */
  const tabDeepLinkHandled = useRef(false);
  useEffect(() => {
    if (tabDeepLinkHandled.current) return;
    const t = searchParams.get('tab');
    if (!t) return;
    const valid: FundsTab[] = ['deposit', 'withdrawal', 'transfer', 'history'];
    if ((valid as string[]).includes(t)) {
      tabDeepLinkHandled.current = true;
      setTab(t as FundsTab);
    }
  }, [searchParams]);


  const submitWithdraw = async (stepUpChallengeId?: string) => {
    if (demoFundingBlocked) {
      toast.error(DEMO_FUNDING_MSG);
      return;
    }
    const amt = parseFloat(withdrawAmount);
    if (!amt || amt <= 0) {
      toast.error('Enter a valid amount');
      return;
    }
    if (withdrawChannel === 'crypto') {
      const opt = WITHDRAW_NETWORK_OPTIONS.find((o) => o.network === withdrawNetwork)
        ?? WITHDRAW_NETWORK_OPTIONS[0]!;
      const addr = withdrawCryptoAddress.trim();
      if (!addr) {
        toast.error('Enter your USDT wallet address');
        return;
      }
      if (!opt.addressRegex.test(addr)) {
        toast.error(`Invalid ${opt.label} address. ${opt.addressHint}`);
        return;
      }
      if (withdrawalStepUpRequired && !stepUpChallengeId) {
        setWithdrawStepUpOpen(true);
        return;
      }
      setWithdrawSubmitting(true);
      try {
        await api.post('/wallet/withdraw/onchain', {
          network: opt.network,
          amount: amt,
          destination_address: addr,
          source: wallet?.wallet_account ? fundTargetPreference : undefined,
          step_up_challenge_id: stepUpChallengeId,
        });
        toast.success(`Withdrawal of $${amt.toLocaleString()} submitted — pending approval`);
        setWithdrawCryptoAddress('');
        void fetchData(true);
      } catch (err) {
        // Withdrawal-time KYC check — the backend 403s with this exact
        // string when the user's identity isn't verified yet.
        if (err instanceof Error && err.message === 'KYC_REQUIRED') {
          toast.error('Complete KYC verification to withdraw funds.');
          router.push('/kyc');
        } else if (isStepUpError(err)) {
          // Server requires (or rejected) the step-up — verify and retry.
          setWithdrawStepUpOpen(true);
        } else {
          toast.error(err instanceof Error ? err.message : 'Withdrawal failed');
        }
      } finally {
        setWithdrawSubmitting(false);
      }
      return;
    }

    const upi = manualWithdrawUpi.trim();
    if (!upi && !manualWithdrawQrFile) {
      toast.error('Enter your UPI ID and/or upload a QR code for manual payout');
      return;
    }
    if (withdrawalStepUpRequired && !stepUpChallengeId) {
      setWithdrawStepUpOpen(true);
      return;
    }
    setWithdrawSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('amount', String(amt));
      fd.append('upi_id', upi);
      fd.append('payout_notes', manualWithdrawNotes.trim());
      if (manualWithdrawQrFile) fd.append('file', manualWithdrawQrFile);
      if (wallet?.wallet_account) fd.append('source', fundTargetPreference);
      if (stepUpChallengeId) fd.append('step_up_challenge_id', stepUpChallengeId);
      const token = api.getToken();
      // Multipart uploads bypass the api client (it sets a JSON
       // content-type) but we still need the absolute API base so the
       // request lands on the gateway (api.swisscresta.com) and not on
       // whichever marketing apex / trader subdomain the user is on.
      const res = await fetch(`${getApiBase()}/wallet/withdraw/manual`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
        credentials: 'include',
      });
      const raw = await res.text();
      let json: { detail?: unknown; message?: string } = {};
      try {
        json = raw ? JSON.parse(raw) : {};
      } catch {
        throw new Error(raw.slice(0, 200) || `Request failed (${res.status})`);
      }
      if (!res.ok) {
        const d = json.detail;
        const msg =
          typeof d === 'string'
            ? d
            : Array.isArray(d)
              ? d.map((x: { msg?: string }) => x.msg).join(', ')
              : 'Withdrawal failed';
        throw new Error(msg);
      }
      toast.success(`Manual withdrawal of $${amt.toLocaleString()} submitted — pending approval`);
      void fetchData(true);
    } catch (err) {
      // Withdrawal-time KYC check — the backend 403s with this exact
      // string when the user's identity isn't verified yet.
      if (err instanceof Error && err.message === 'KYC_REQUIRED') {
        toast.error('Complete KYC verification to withdraw funds.');
        router.push('/kyc');
      } else if (isStepUpError(err)) {
        setWithdrawStepUpOpen(true);
      } else {
        toast.error(err instanceof Error ? err.message : 'Withdrawal failed');
      }
    } finally {
      setWithdrawSubmitting(false);
    }
  };

  const submitDeposit = async () => {
    if (demoFundingBlocked) {
      toast.error(DEMO_FUNDING_MSG);
      return;
    }
    // Crypto requires a real amount (user pays exactly that to admin's
    // QR). Local Banking is a permission request — admin sets the
    // final amount at approval time, so 0 is OK here.
    const amt = depositUiSection === 'local_banking'
      ? (parseFloat(depositAmount) || 0)
      : parseFloat(depositAmount);
    if (depositUiSection !== 'local_banking' && (!amt || amt <= 0)) {
      toast.error('Enter a valid amount');
      return;
    }
    // ── Crypto channel: user pays via admin's QR / wallet info shown
    //   in the panel, then uploads proof + reference. Existing manual
    //   deposit endpoint handles the row + admin review.
    if (depositUiSection === 'crypto') {
      // If admin hasn't configured any manual destination, the user has
      // no place to send funds outside the gateway — they should use
      // "Pay with crypto gateway" instead of hitting Continue.
      const hasManualDestination = !!(
        manualBankInfo &&
        (manualBankInfo.bank_name ||
          manualBankInfo.upi_id ||
          manualBankInfo.qr_code_url ||
          manualBankInfo.wallet_address)
      );
      if (!hasManualDestination) {
        toast.error('No manual payment destination configured — use "Pay with crypto gateway".');
        return;
      }
      if (!depositTxId.trim()) {
        toast.error('Enter your transaction reference / tx hash');
        return;
      }
      if (!depositProofFile) {
        toast.error('Upload a screenshot of your payment');
        return;
      }
      setDepositSubmitting(true);
      try {
        const fd = new FormData();
        fd.append('amount', String(amt));
        fd.append('transaction_id', depositTxId.trim());
        fd.append('file', depositProofFile);
        if (wallet?.wallet_account) fd.append('target', fundTargetPreference);
        const token = api.getToken();
        const res = await fetch(`${getApiBase()}/wallet/deposit/manual`, {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: fd,
          credentials: 'include',
        });
        const raw = await res.text();
        let json: { detail?: unknown; message?: string } = {};
        try {
          json = raw ? JSON.parse(raw) : {};
        } catch {
          throw new Error(raw.slice(0, 200) || `Request failed (${res.status})`);
        }
        if (!res.ok) {
          const d = json.detail;
          const msg =
            typeof d === 'string'
              ? d
              : Array.isArray(d)
                ? d.map((x: { msg?: string }) => x.msg).join(', ')
                : 'Deposit failed';
          throw new Error(msg);
        }
        toast.success(`Deposit of $${amt.toLocaleString()} submitted — pending approval`);
        setDepositAmount('');
        setDepositTxId('');
        setDepositProofFile(null);
        void fetchData(true);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Deposit failed');
      } finally {
        setDepositSubmitting(false);
      }
      return;
    }

    // ── Local Banking channel: user just submits an amount. Admin
    //   pushes back a payment link out of band (via the
    //   /wallet/deposit/local-banking endpoint). No KYC gate — identity
    //   is verified at withdrawal time instead.
    setDepositSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('amount', String(amt));
      const token = api.getToken();
      const res = await fetch(`${getApiBase()}/wallet/deposit/local-banking`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
        credentials: 'include',
      });
      const raw = await res.text();
      let json: { detail?: unknown; message?: string } = {};
      try {
        json = raw ? JSON.parse(raw) : {};
      } catch {
        throw new Error(raw.slice(0, 200) || `Request failed (${res.status})`);
      }
      if (!res.ok) {
        const d = json.detail;
        const msg =
          typeof d === 'string'
            ? d
            : Array.isArray(d)
              ? d.map((x: { msg?: string }) => x.msg).join(', ')
              : 'Request failed';
        // Backend signals missing KYC as a special detail string so we can
        // route the user straight to the form instead of confusing copy.
        if (msg === 'KYC_REQUIRED') {
          toast.error('Complete KYC verification to continue.');
          router.push('/kyc');
          return;
        }
        throw new Error(msg);
      }
      toast.success(
        "Deposit request submitted. Our team will review your KYC and share payment details with you shortly.",
      );
      setDepositAmount('');
      void fetchData(true);
      void loadLocalBankingRequests();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setDepositSubmitting(false);
    }
  };

  /**
   * "I've Paid" — the user has paid via the admin's payment link and is
   * uploading their proof so the admin can confirm and credit the wallet.
   */
  const submitLocalBankingProof = async (depositId: string) => {
    const amt = parseFloat(confirmAmount);
    if (!amt || amt <= 0) {
      toast.error('Enter the amount you paid');
      return;
    }
    if (!confirmTxId.trim()) {
      toast.error('Enter the UTR / UPI reference of your payment');
      return;
    }
    if (!confirmFile) {
      toast.error('Upload a screenshot or PDF of your payment');
      return;
    }
    setConfirmSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('amount', String(amt));
      fd.append('transaction_id', confirmTxId.trim());
      fd.append('file', confirmFile);
      const token = api.getToken();
      const res = await fetch(
        `${getApiBase()}/wallet/deposit/local-banking/${depositId}/confirm-payment`,
        {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: fd,
          credentials: 'include',
        },
      );
      const raw = await res.text();
      let json: { detail?: unknown } = {};
      try { json = raw ? JSON.parse(raw) : {}; } catch { throw new Error(raw.slice(0, 200) || `Request failed (${res.status})`); }
      if (!res.ok) {
        const d = json.detail;
        const msg =
          typeof d === 'string'
            ? d
            : Array.isArray(d)
              ? d.map((x: { msg?: string }) => x.msg).join(', ')
              : 'Could not submit proof';
        throw new Error(msg);
      }
      toast.success("Proof submitted. We'll confirm and credit your wallet shortly.");
      setConfirmingId(null);
      setConfirmAmount('');
      setConfirmTxId('');
      setConfirmFile(null);
      void loadLocalBankingRequests();
      void fetchData(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not submit proof');
    } finally {
      setConfirmSubmitting(false);
    }
  };


  // Validation flags ------------------------------------------------------

  const depositAccount = useMemo(
    () => liveAccounts.find((a) => a.id === depositAccountId) ?? null,
    [liveAccounts, depositAccountId],
  );
  const depositMinDeposit = Number(depositAccount?.account_group?.minimum_deposit ?? 0);
  const depositAmountNumber = parseFloat(depositAmount);
  const depositAmountValid =
    !Number.isNaN(depositAmountNumber) &&
    depositAmountNumber > 0 &&
    (depositMinDeposit <= 0 || depositAmountNumber >= depositMinDeposit);
  const depositCanContinue =
    !demoFundingBlocked &&
    !depositSubmitting &&
    !!depositAccountId &&
    // Crypto needs amount; LB amount is optional (admin sets it later).
    (depositUiSection === 'local_banking' ? true : depositAmountValid);

  const withdrawAmountNumber = parseFloat(withdrawAmount);
  const withdrawAmountValid = !Number.isNaN(withdrawAmountNumber) && withdrawAmountNumber > 0;
  const withdrawAddrTrimmed = withdrawCryptoAddress.trim();
  const withdrawActiveNetwork =
    WITHDRAW_NETWORK_OPTIONS.find((o) => o.network === withdrawNetwork)
    ?? WITHDRAW_NETWORK_OPTIONS[0]!;
  const withdrawAddrValid =
    withdrawChannel !== 'crypto'
      ? true
      : withdrawAddrTrimmed.length > 0 && withdrawActiveNetwork.addressRegex.test(withdrawAddrTrimmed);
  const withdrawCanContinue =
    !demoFundingBlocked &&
    !withdrawSubmitting &&
    !!withdrawAccountId &&
    withdrawAmountValid &&
    withdrawAddrValid;


  if (loading) {
    return (
      <DashboardShell>
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 py-16">
          <div className="w-10 h-10 border-[3px] border-[#E94E1B] border-t-transparent rounded-full animate-spin" />
          <span className="text-sm font-medium text-text-tertiary">Loading wallet…</span>
        </div>
      </DashboardShell>
    );
  }

  if (isDemo) {
    return (
      <DashboardShell>
        <DemoLockGate
          feature="Deposits & Withdrawals"
          description="Funding is only available on real trading accounts. Register a live account to deposit, withdraw and transfer funds."
        >
          <></>
        </DemoLockGate>
      </DashboardShell>
    );
  }

  // ── Render -----------------------------------------------------------

  /** Top tab bar (underline style). */
  const renderTabBar = () => {
    const tabs: { id: FundsTab; label: string }[] = [
      { id: 'deposit', label: 'Deposit' },
      { id: 'withdrawal', label: 'Withdrawal' },
      { id: 'transfer', label: 'Transfer Between Accounts' },
      { id: 'history', label: 'Transaction History' },
    ];
    return (
      <div className="border-b border-border-primary">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={clsx(
                  'relative -mb-px py-3 text-sm transition-colors whitespace-nowrap',
                  active
                    ? 'font-bold text-text-primary'
                    : 'font-medium text-text-tertiary hover:text-text-primary',
                )}
              >
                {t.label}
                {active && (
                  <span className="absolute left-0 right-0 -bottom-px h-[2px] bg-[#0A0A0A] rounded-full" />
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  // -----------------------------------------------------------------
  // Tab bodies
  // -----------------------------------------------------------------

  // Non-migrated users fund through the main wallet: deposits land there and
  // withdrawals come from it; trading accounts are funded via the Transfer
  // tab. Migrated / wallet-bound users pick a real account row directly.
  const accountOptionsForFunding = wallet?.wallet_account
    ? liveAccounts.map((a) => ({
        id: a.id,
        label: `${a.account_group?.name || 'Standard'} · ${a.account_number || a.id.slice(0, 8)}`,
        sublabel: formatCurrency(Number(a.balance) || 0, a.currency || wallet?.currency || 'USD'),
      }))
    : [
        {
          id: MAIN_WALLET_OPTION_ID,
          label: 'Main Wallet',
          sublabel: formatCurrency(Number(wallet?.main_wallet_balance ?? 0), wallet?.currency || 'USD'),
        },
      ];

  return (
    <DashboardShell mainClassName="flex flex-col min-h-0 overflow-hidden p-0 bg-bg-card">
      <div className="dashboard-main-scroll flex-1 min-h-0 min-w-0 overflow-y-auto bg-bg-card">
        <div className="w-full px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 space-y-6">
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-3xl font-bold tracking-tight text-text-primary">Funds</h1>
            <button
              type="button"
              onClick={() => void fetchData(true)}
              disabled={refreshing}
              className={clsx(
                'p-2 rounded-lg border border-border-primary bg-bg-card hover:bg-bg-input transition-all active:scale-95 shrink-0',
                refreshing && 'animate-spin cursor-not-allowed opacity-50',
              )}
              aria-label="Refresh wallet"
            >
              <RefreshCcw className="w-4 h-4 text-text-tertiary" />
            </button>
          </div>

          {loadError && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {loadError}
            </div>
          )}

          {demoFundingBlocked && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-3 py-2.5 text-xs text-red-900">
              <p className="font-bold">Demo account — funding disabled</p>
              <p className="mt-1 leading-relaxed">{DEMO_FUNDING_MSG}</p>
            </div>
          )}

          {renderTabBar()}

          <div className="pt-2">
            {tab === 'deposit' && (
              <DepositTab
                accountOptionsForFunding={accountOptionsForFunding}
                confirmAmount={confirmAmount}
                confirmSubmitting={confirmSubmitting}
                confirmTxId={confirmTxId}
                confirmingId={confirmingId}
                cryptoGatewayBusy={cryptoGatewayBusy}
                depositAccount={depositAccount}
                depositAccountId={depositAccountId}
                depositAmount={depositAmount}
                depositAmountValid={depositAmountValid}
                depositCanContinue={depositCanContinue}
                depositMinDeposit={depositMinDeposit}
                depositSubmitting={depositSubmitting}
                depositTxId={depositTxId}
                depositUiSection={depositUiSection}
                localBankingRequests={localBankingRequests}
                manualBankInfo={manualBankInfo}
                openCryptoGatewayCheckout={openCryptoGatewayCheckout}
                openRazorpayCheckout={openRazorpayCheckout}
                openRazorpayForAwaitingDeposit={openRazorpayForAwaitingDeposit}
                rzpCreatingForId={rzpCreatingForId}
                rzpPayAmountByDeposit={rzpPayAmountByDeposit}
                setConfirmAmount={setConfirmAmount}
                setConfirmFile={setConfirmFile}
                setConfirmTxId={setConfirmTxId}
                setConfirmingId={setConfirmingId}
                setDepositAccountId={setDepositAccountId}
                setDepositAmount={setDepositAmount}
                setDepositProofFile={setDepositProofFile}
                setDepositTxId={setDepositTxId}
                setDepositUiSection={setDepositUiSection}
                setRzpPayAmountByDeposit={setRzpPayAmountByDeposit}
                submitDeposit={submitDeposit}
                submitLocalBankingProof={submitLocalBankingProof}
                wallet={wallet}
              />
            )}
            {tab === 'withdrawal' && (
              <WithdrawalTab
                accountOptionsForFunding={accountOptionsForFunding}
                fmt={fmt}
                kycApproved={kycApproved}
                linkedWalletAddress={linkedWalletAddress}
                liveAccounts={liveAccounts}
                manualWithdrawNotes={manualWithdrawNotes}
                manualWithdrawUpi={manualWithdrawUpi}
                router={router}
                setManualWithdrawNotes={setManualWithdrawNotes}
                setManualWithdrawQrFile={setManualWithdrawQrFile}
                setManualWithdrawUpi={setManualWithdrawUpi}
                setWithdrawAccountId={setWithdrawAccountId}
                setWithdrawAmount={setWithdrawAmount}
                setWithdrawCryptoAddress={setWithdrawCryptoAddress}
                setWithdrawNetwork={setWithdrawNetwork}
                setWithdrawUiSection={setWithdrawUiSection}
                submitWithdraw={submitWithdraw}
                wallet={wallet}
                withdrawAccountId={withdrawAccountId}
                withdrawActiveNetwork={withdrawActiveNetwork}
                withdrawAddrTrimmed={withdrawAddrTrimmed}
                withdrawAddrValid={withdrawAddrValid}
                withdrawAmount={withdrawAmount}
                withdrawAmountNumber={withdrawAmountNumber}
                withdrawCanContinue={withdrawCanContinue}
                withdrawCryptoAddress={withdrawCryptoAddress}
                withdrawNetwork={withdrawNetwork}
                withdrawSubmitting={withdrawSubmitting}
                withdrawUiSection={withdrawUiSection}
              />
            )}
            {tab === 'transfer' && (
              <TransferTab
                wallet={wallet}
                liveAccounts={liveAccounts}
                transferSourceId={transferSourceId}
                transferDestinationId={transferDestinationId}
                transferAmount={transferAmount}
                transferCanContinue={transferCanContinue}
                transferSubmitting={transferSubmitting}
                submitTransfer={submitTransfer}
                setTransferSourceId={setTransferSourceId}
                setTransferDestinationId={setTransferDestinationId}
                setTransferAmount={setTransferAmount}
              />
            )}
            {tab === 'history' && (
              <HistoryTab
                wallet={wallet}
                historyItems={historyItems}
                historyLoading={historyLoading}
                historyPager={historyPager}
                fmt={fmt}
                userEmail={userEmail}
                userFullName={userFullName}
              />
            )}
          </div>
        </div>
      </div>
      <StepUpDialog
        open={withdrawStepUpOpen}
        action="withdrawal"
        title="Confirm your withdrawal"
        description="For your security, confirm this withdrawal with a one-time code."
        onClose={() => setWithdrawStepUpOpen(false)}
        onVerified={async (challengeId) => {
          setWithdrawStepUpOpen(false);
          await submitWithdraw(challengeId);
        }}
      />
    </DashboardShell>
  );
}


export default function WalletPage() {
  return (
    <Suspense
      fallback={
        <DashboardShell>
          <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 py-16">
            <div className="w-10 h-10 border-[3px] border-[#E94E1B] border-t-transparent rounded-full animate-spin" />
            <span className="text-sm font-medium text-text-tertiary">Loading wallet…</span>
          </div>
        </DashboardShell>
      }
    >
      <WalletPageContent />
    </Suspense>
  );
}
