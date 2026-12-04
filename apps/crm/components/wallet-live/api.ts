"use client";

// Browser side of the wallet BFF (app/api/wallet/[...path]/route.ts). Live builds only.

import * as React from "react";
import { toast } from "sonner";
import { tr } from "@aetherismarkets/i18n/react";
import type { MessageKey } from "@aetherismarkets/i18n";
import { readCached, writeCached } from "@aetherismarkets/ui/swr-cache";

export type Chain = "bsc" | "tron";

export interface Balance {
  currency: string;
  available: string;
  locked: string;
}

export interface ChainConfig {
  chain: Chain;
  network: string;
  token: string;
  token_contract: string;
  decimals: number;
  evm_chain_id: number | null;
  confirmations: number;
  deposits_enabled: boolean;
  withdrawals_enabled: boolean;
  min_deposit: string;
  withdraw_fee: string;
}

/** An off-chain way to be paid: switched on and priced in the Back Office (wallet `withdraw_methods`). */
export interface WithdrawMethodConfig {
  method: "upi";
  enabled: boolean;
  /** What the client is paid in, e.g. INR. */
  currency: string;
  /** Units of `currency` per 1 USDT. Only a priced method reaches the client. */
  rate: string | null;
  fee_flat: string;
  min_amount: string | null;
  max_amount: string | null;
  instructions: string | null;
}

export interface WalletConfig {
  chains: ChainConfig[];
  /** Empty when the broker offers crypto payouts only. */
  withdraw_methods?: WithdrawMethodConfig[];
  /** False while the emailed confirmation is stood down (WITHDRAWAL_STEPUP=off). Absent means on. */
  stepup_withdrawal?: boolean;
  limits: {
    withdraw_min: string;
    withdraw_max: string;
    withdraw_daily_max: string;
    withdraw_fee_flat: string;
    withdraw_fee_pct: string;
    deposit_cooldown_hours: number;
    intent_ttl_minutes: number;
  };
}

export interface Intent {
  id: string;
  chain: Chain;
  network: string;
  currency: string;
  amount: string;
  address: string;
  token_contract: string;
  decimals: number;
  evm_chain_id: number | null;
  status: "open" | "submitted" | "completed" | "expired";
  expires_at: string;
  created_at: string;
  confirmations?: number;
}

export type DepositStatus = "pending" | "confirming" | "credited" | "failed" | "review" | "unmatched" | "rejected";

export interface Deposit {
  id: number;
  intent_id: string | null;
  chain: Chain;
  network: string;
  tx_hash: string;
  explorer_url: string;
  from_address: string | null;
  amount: string | null;
  expected_amount: string | null;
  confirmations: number;
  required_confirmations: number;
  status: DepositStatus;
  review_reason: string | null;
  failure_reason: string | null;
  credited_at: string | null;
  created_at: string;
}

export type WithdrawalStatus = "requested" | "approved" | "rejected" | "cancelled" | "paid" | "completed";

export interface Withdrawal {
  id: number;
  /** "crypto" pays a wallet address, "upi" pays a UPI ID in local currency. */
  method: "crypto" | "upi";
  chain: Chain | null;
  network: string | null;
  to_address: string;
  amount: string;
  fee: string;
  net_amount: string;
  status: WithdrawalStatus;
  reason: string | null;
  payout_tx_hash: string | null;
  explorer_url: string | null;
  payout_confirmations: number;
  /** Off-chain payouts: the bank reference staff recorded, and the amount promised at request time. */
  payout_reference: string | null;
  payout_currency: string | null;
  payout_amount: string | null;
  payout_rate: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface Overview {
  balances: Balance[];
  pending_deposits: Deposit[];
  open_withdrawals: Withdrawal[];
  limits: { used_today: string; remaining_today: string; daily_max: string; cooldown_until: string | null };
  notifications_unread: number;
}

export interface ActivityItem {
  type: "deposit" | "withdrawal" | "transfer" | "other";
  id: string;
  status: string;
  amount: string | null;
  currency: string;
  chain: Chain | null;
  network: string | null;
  tx_hash: string | null;
  explorer_url: string | null;
  login: number | null;
  direction: "in" | "out";
  kind: string | null;
  fee: string | null;
  net_amount: string | null;
  note: string | null;
  address: string | null;
  confirmations: number | null;
  required_confirmations: number | null;
  created_at: string;
  updated_at: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface TradingTransfer {
  id: number;
  login: number;
  direction: "to_trading" | "from_trading";
  amount: string;
  status: "pending" | "completed" | "failed";
  error_message: string | null;
  engine_amount: string | null;
  engine_currency: string | null;
  created_at: string;
}

export interface Notification {
  id: number;
  kind: string;
  title: string;
  body: string;
  read: boolean;
  created_at: string;
}

export class WalletError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

const FRIENDLY: Record<string, MessageKey> = {
  unavailable: "wallet.error.unavailable",
  insufficient_funds: "wallet.error.insufficientFunds",
};

export async function walletApi<T>(path: string, init?: { body?: unknown; signal?: AbortSignal; headers?: Record<string, string> }): Promise<T> {
  const post = init?.body !== undefined;
  let res: Response;
  try {
    res = await fetch(`/api/wallet/${path}`, {
      method: post ? "POST" : "GET",
      headers: post ? { "content-type": "application/json", ...(init?.headers ?? {}) } : undefined,
      body: post ? JSON.stringify(init?.body) : undefined,
      cache: "no-store",
      signal: init?.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new WalletError(0, "network", tr("common.networkError"));
  }
  const data = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string; field?: string } };
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      window.location.assign(`/api/auth/expired?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
    const code = data.error?.code ?? "error";
    const friendly = FRIENDLY[code] ? tr(FRIENDLY[code]) : undefined;
    throw new WalletError(res.status, code, (res.status >= 500 && friendly) || data.error?.message || friendly || tr("common.errorRetry"), data.error?.field);
  }
  return data as T;
}

export function walletToast(title: string, e: unknown) {
  toast.error(title, { description: e instanceof Error ? e.message : tr("common.errorRetry") });
}

/** Whether the browser currently has a connection. Clients are on mobile data more often than not, so a poll
 *  that keeps firing into a dropped link - and a one-shot fetch that never tries again after one - is the
 *  difference between a page that heals itself and one the client has to reload. */
function useOnline() {
  // the server and the first paint assume a connection, so nothing shows an offline error before it is true
  const [online, setOnline] = React.useState(true);
  React.useEffect(() => {
    const read = () => setOnline(navigator.onLine);
    read();
    window.addEventListener("online", read);
    window.addEventListener("offline", read);
    return () => {
      window.removeEventListener("online", read);
      window.removeEventListener("offline", read);
    };
  }, []);
  return online;
}

/** Polls a wallet BFF path every `ms` while the tab is visible (ms = 0: once).
 *  Offline it waits, and fetches again the moment the connection returns - that retry is what repairs a
 *  one-shot path, which has no poll of its own to fall back on.
 *  Opened again, a page starts from this tab's last answer while it refetches (@aetherismarkets/ui/swr-cache). */
export function useWallet<T>(path: string | null, ms = 0) {
  const [data, setData] = React.useState<T | null>(() => (path ? (readCached<T>(`wallet:${path}`) ?? null) : null));
  const [error, setError] = React.useState<WalletError | null>(null);
  const [tick, setTick] = React.useState(0);
  const online = useOnline();
  // consecutive failures, so a failing path is backed off rather than retried at full rate
  const fails = React.useRef(0);
  const reload = React.useCallback(() => setTick((t) => t + 1), []);
  React.useEffect(() => {
    if (!path) return;
    if (!online) {
      setError(new WalletError(0, "offline", tr("common.offline")));
      return;
    }
    const cached = readCached<T>(`wallet:${path}`);
    if (cached !== undefined) setData(cached);
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ctl = new AbortController();
    const run = async () => {
      if (stop) return;
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        try {
          const d = await walletApi<T>(path, { signal: ctl.signal });
          if (stop) return;
          fails.current = 0;
          setData(d);
          writeCached(`wallet:${path}`, d);
          setError(null);
        } catch (e) {
          if (stop || (e as Error).name === "AbortError") return;
          fails.current += 1;
          setError(e instanceof WalletError ? e : new WalletError(0, "error", tr("wallet.error.generic")));
        }
      }
      // a failing path backs off to at most eight times the normal interval
      if (!stop && ms > 0) timer = setTimeout(run, ms * Math.min(2 ** fails.current, 8));
    };
    run();
    return () => {
      stop = true;
      ctl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [path, ms, tick, online]);
  return { data, error, loading: data === null && error === null, reload };
}

/** A fresh request id per submitted form (the service makes the request idempotent on it). */
export function requestId() {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** "1234.5" → "1,234.50" (display only; amounts stay strings end to end). */
export function fmt(v: string | number | null | undefined, dp = 2) {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  if (!Number.isFinite(n)) return "—";
  const decimals = Math.max(dp, Math.min(6, (String(v ?? "").split(".")[1] ?? "").replace(/0+$/, "").length));
  return n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: decimals });
}

export function usdtAvailable(o: Pick<Overview, "balances"> | null | undefined) {
  return o?.balances.find((b) => b.currency === "USDT") ?? { currency: "USDT", available: "0", locked: "0" };
}

export const CHAIN_LABEL: Record<Chain, { name: string; short: string; wallet: string }> = {
  bsc: { name: "BNB Smart Chain", short: "BEP20", wallet: "MetaMask" },
  tron: { name: "TRON", short: "TRC20", wallet: "TronLink" },
};

/** Address format check (the service validates checksums too). */
export function addressLooksValid(chain: Chain, a: string) {
  const v = a.trim();
  return chain === "bsc" ? /^0x[0-9a-fA-F]{40}$/.test(v) : /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(v);
}

/** UPI ID check, the same shape the wallet service enforces (`normalize_upi_id`). */
export function upiLooksValid(id: string) {
  return /^[a-z0-9][a-z0-9.\-_]{0,190}@[a-z][a-z0-9]{1,63}$/i.test(id.trim());
}

/** How a withdrawal is paid, for a one-line label: the network short name, or the method ("UPI"). */
export function railLabel(w: { method?: "crypto" | "upi"; chain: Chain | null }) {
  return w.chain ? CHAIN_LABEL[w.chain].short : (w.method ?? "upi").toUpperCase();
}

/** What the client receives off chain, at the rate the quote carries. */
export function payoutLabel(currency: string, amount: string) {
  const n = Number(amount);
  return `${Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : amount} ${currency}`;
}
