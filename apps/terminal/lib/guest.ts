import { toast } from "@/lib/notify";
import { IS_LIVE, type TradingAccount } from "@aetherismarkets/mock";
import { tr } from "@aetherismarkets/i18n/react";

/**
 * Live builds (`GUEST_MODE`): accounts, orders and positions come from the trading engine. Until a
 * trading account is logged in, the terminal runs in guest mode: charts, quotes, symbol specs,
 * indicators, drawings, alerts and the AI Trader composer work; every trade action points to the Client Area.
 * Demo builds keep the full mock-account showcase.
 */
export const GUEST_MODE = IS_LIVE;

export const CLIENT_AREA = (process.env.NEXT_PUBLIC_CLIENT_AREA_URL ?? "http://localhost:3000").replace(/\/+$/, "");
export const REGISTER_URL = `${CLIENT_AREA}/register`;
export const SIGNIN_URL = `${CLIENT_AREA}/login`;
/**
 * The Client Area's one-click launcher (apps/crm/app/trade/launch). The trading room has no login, logout or
 * password form: a visitor without a session is sent there, and it signs them straight back in with a one-time SSO
 * token for their account (or asks them to sign in to the Client Area / open an account first).
 */
export const LAUNCH_URL = `${CLIENT_AREA}/trade/launch`;
/** Kept for existing imports: every "log in" path now goes through the launcher. */
export const LOGIN_URL = LAUNCH_URL;

const LAUNCH_GUARD = "aetheris-launch-at";

/**
 * Send the browser to the launcher (it comes back signed in). Returns false without navigating when it already
 * bounced in the last 20 s, so a launcher that cannot sign the visitor in never loops.
 */
export function launch(params?: Record<string, string | null | undefined>): boolean {
  try {
    const at = Number(sessionStorage.getItem(LAUNCH_GUARD) ?? 0);
    if (Date.now() - at < 20_000) return false;
    sessionStorage.setItem(LAUNCH_GUARD, String(Date.now()));
  } catch {
    /* storage blocked: still launch once */
  }
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v) q.set(k, v);
  const qs = q.toString();
  window.location.replace(`${LAUNCH_URL}${qs ? `?${qs}` : ""}`);
  return true;
}

/** A session was established: the next expiry may bounce through the launcher again. */
export function launchSucceeded() {
  try {
    sessionStorage.removeItem(LAUNCH_GUARD);
  } catch {
    /* ignore */
  }
}

export const GUEST_LOGIN = "guest";
// English copies kept for existing imports; UI should render t("trader.guest.title") / t("trader.guest.text").
export const GUEST_TITLE = "Open your trading room";
export const GUEST_TEXT = "Open a trading account in the Client Area, then press Trade. No separate login needed.";

/**
 * Placeholder the store hands out as `account` while in guest mode, so account-shaped code never has
 * to deal with `undefined`. It is never shown: guest UI checks `T.guest` and renders its own copy.
 */
export const GUEST_ACCOUNT: TradingAccount = {
  login: GUEST_LOGIN,
  type: "live",
  group: "Standard",
  mode: "hedging",
  cent: false,
  server: "Aetheris Markets Market Data",
  leverage: 1,
  currency: "USD",
  balance: 0,
  equity: 0,
  credit: 0,
  margin: 0,
  createdAt: "",
  swapFree: false,
};

export function openRegister() {
  window.open(REGISTER_URL, "_blank", "noopener");
}
export function openSignIn() {
  window.open(SIGNIN_URL, "_blank", "noopener");
}

let lastNotice = 0;
/** Explains a blocked trade action (order ticket, one-click, DOM, F9…) with a link to open an account. */
export function guestNotice(what?: string) {
  const now = Date.now();
  if (now - lastNotice < 600) return; // one toast per click burst (e.g. double-clicks)
  lastNotice = now;
  toast(tr("trader.guest.title"), {
    id: "aetherismarkets-guest",
    description: `${what ? `${tr("trader.guest.needsAccount", { what })} ` : ""}${tr("trader.guest.noticeText")}`,
    action: { label: tr("trader.guest.logIn"), onClick: () => window.location.assign(LAUNCH_URL) },
  });
}
