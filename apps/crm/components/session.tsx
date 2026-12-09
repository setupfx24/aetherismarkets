"use client";

import * as React from "react";
import { IS_DEMO, ME } from "@aetherismarkets/mock";
import type { GatewayUser } from "@/lib/gateway";
import { setReadCacheOwner } from "@aetherismarkets/ui/swr-cache";

export type SessionUser = GatewayUser;

/** The sample client that demo builds browse as (built from the mock ME), no sign-in needed. */
export const DEMO_USER: SessionUser = {
  id: 80412,
  email: ME.email,
  first_name: ME.firstName,
  last_name: ME.name.split(" ").slice(1).join(" "),
  name: ME.name,
  phone_dial: ME.phone.split(" ")[0]!,
  phone: ME.phone.split(" ").slice(1).join(" "),
  country: ME.country,
  date_of_birth: ME.dob,
  kyc_status: ME.kycStatus,
  email_verified: true,
  referral_code: ME.referralCode,
  created_at: `${ME.memberSince}T09:00:00Z`,
  tenant: { slug: "aetherismarkets", name: "Aetheris Markets" },
};

const SessionContext = React.createContext<SessionUser | null>(null);

/** `user` is the gateway client; demo builds pass nothing and get DEMO_USER. */
export function SessionProvider({ user, children }: { user?: SessionUser; children: React.ReactNode }) {
  // cached reads (show-then-refresh on revisits) belong to this session; set during render so the first page
  // already reads with the right owner (idempotent; demo builds cache nothing)
  setReadCacheOwner(user && !IS_DEMO ? `${user.id}:${user.session?.id ?? ""}:${user.viewer?.id ?? ""}` : null);
  return <SessionContext.Provider value={user ?? (IS_DEMO ? DEMO_USER : null)}>{children}</SessionContext.Provider>;
}

/** True for a view-only session (D90) or a read-only staff session (Back Office "Log in as client"): pages hide
 *  their account actions (the servers refuse them anyway). */
export function useReadOnly(): boolean {
  const u = React.useContext(SessionContext) as (SessionUser & { impersonation?: { mode?: string } | null }) | null;
  return !!u?.viewer || u?.impersonation?.mode === "read_only";
}

/** The signed-in client. Only usable inside the (app) layout. */
export function useSession(): SessionUser {
  const u = React.useContext(SessionContext);
  if (!u) throw new Error("useSession must be used inside SessionProvider");
  return u;
}

const TERMINAL_ORIGIN = (process.env.NEXT_PUBLIC_TERMINAL_URL ?? "http://localhost:3002").replace(/\/+$/, "");

/** Where the browser goes after the Client Area session ends: through Aetheris Trader's logout-all (its session
 *  cookie is its own), so signing out here also signs out of the trading room. */
export function afterLogoutUrl(): string {
  if (IS_DEMO) return "/login";
  return `${TERMINAL_ORIGIN}/api/engine/logout-all?next=${encodeURIComponent(`${window.location.origin}/login`)}`;
}

export async function logout() {
  if (!IS_DEMO) await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {});
  window.location.assign(afterLogoutUrl());
}

export const KYC_CHIP: Record<SessionUser["kyc_status"], { tone: "warn" | "up" | "down"; label: string }> = {
  unverified: { tone: "warn", label: "Verify your identity" },
  pending: { tone: "warn", label: "KYC in review" },
  verified: { tone: "up", label: "Verified" },
  rejected: { tone: "down", label: "KYC rejected" },
};
