"use client";

// The Aetheris account card: every account and every account type is drawn as a payment-card face (ISO ID-1,
// 85.6 × 53.98 mm, so 1.586 : 1). One face, one set of tier finishes (`k-dc-*` in globals.css): the account
// types page, the open-account wizard, the accounts list and the dashboard all show the same card for the same
// account type, so a client recognises "their" Standard or ECN card anywhere.
//
// Type scales with the card (container query units), so the same face works at 260 px in a 4-up grid and at
// 420 px on the dashboard.

import * as React from "react";
import { LogoMark, cn } from "@/components/kit";

/** Finish per engine group code. Unknown codes get the house (teal) finish. */
const TIER: Record<string, string> = {
  cent: "copper",
  standard: "teal",
  pro: "graphite",
  "pro-netting": "graphite",
  ecn: "plum",
  vip: "noir",
  prop: "silver",
};

export function cardTier(code: string | undefined, demo?: boolean) {
  if (demo) return "frost";
  const c = (code ?? "").toLowerCase();
  return TIER[c] ?? (c.startsWith("prop") ? "silver" : c.startsWith("pro") ? "graphite" : "teal");
}

/** "10000001" → "1000 0001"; longer numbers in groups of four. */
export function cardNumber(login: string | number) {
  return String(login).replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ");
}

export type DebitCardProps = {
  /** Engine group code, picks the finish. */
  tier?: string;
  demo?: boolean;
  /** Account type name, printed where a card network's mark would sit. */
  name: string;
  /** Small label at the top end: "REAL", "DEMO", "PROP" or the position mode. */
  badge?: React.ReactNode;
  /** The embossed line: the account number, or a type's tagline. */
  number?: React.ReactNode;
  /** Bottom-start figure (e.g. balance) and its caption. */
  primary?: { label: React.ReactNode; value: React.ReactNode };
  /** Bottom-middle figure (e.g. leverage). */
  secondary?: { label: React.ReactNode; value: React.ReactNode };
  /** Controls drawn over the top end (switcher, add button). */
  overlay?: React.ReactNode;
  selected?: boolean;
  className?: string;
};

export function DebitCard({ tier, demo, name, badge, number, primary, secondary, overlay, selected, className }: DebitCardProps) {
  const finish = cardTier(tier, demo);
  return (
    <div
      className={cn(
        "k-dc relative isolate w-full overflow-hidden rounded-[clamp(14px,5.5cqw,22px)] text-white [container-type:inline-size]",
        `k-dc-${finish}`,
        selected && "k-dc-selected",
        className,
      )}
      style={{ aspectRatio: "1.586 / 1" }}
    >
      {/* guilloché, sheen and edge light are pure CSS layers on ::before / ::after */}
      <div className="absolute inset-0 flex flex-col p-[6.5cqw]">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-[2cqw]">
            <LogoMark variant="glyph" size={20} className="k-dc-ink" />
            <span className="k-dc-ink text-[3.4cqw] font-bold uppercase leading-none tracking-[0.22em] opacity-90">Aetheris</span>
          </div>
          <div className="flex items-center gap-1.5">
            {badge && <span className="k-dc-badge rounded-full px-[2.6cqw] py-[0.9cqw] text-[2.9cqw] font-bold uppercase leading-none tracking-[0.12em]">{badge}</span>}
            {overlay}
          </div>
        </div>

        <div className="mt-[6cqw] flex items-center gap-[3cqw]">
          <Chip />
          <Contactless />
        </div>

        {number != null && (
          <div dir="ltr" className="k-dc-emboss mt-[4.5cqw] truncate font-mono text-[6.4cqw] font-semibold leading-none tracking-[0.14em]">
            {number}
          </div>
        )}

        <div className="mt-auto flex items-end justify-between gap-[3cqw]">
          <div className="flex min-w-0 items-start gap-[6cqw]">
            {primary && <Figure label={primary.label} value={primary.value} big />}
            {secondary && <Figure label={secondary.label} value={secondary.value} />}
          </div>
          <span className="k-dc-network shrink-0 text-end text-[5.2cqw] font-extrabold italic leading-none tracking-[-0.01em]">{name}</span>
        </div>
      </div>
    </div>
  );
}

function Figure({ label, value, big }: { label: React.ReactNode; value: React.ReactNode; big?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[2.6cqw] font-semibold uppercase leading-none tracking-[0.14em] text-white/60">{label}</div>
      <div dir="ltr" className={cn("k-num mt-[1.4cqw] truncate font-semibold leading-none", big ? "text-[5.6cqw]" : "text-[4cqw] text-white/90")}>
        {value}
      </div>
    </div>
  );
}

/** The EMV contact plate. */
function Chip() {
  return (
    <svg viewBox="0 0 50 38" className="k-dc-chip h-auto w-[12.5cqw] min-w-6" aria-hidden>
      <defs>
        <linearGradient id="dc-chip" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6e3a8" />
          <stop offset="0.45" stopColor="#d4ad5c" />
          <stop offset="1" stopColor="#9c7a35" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="49" height="37" rx="7" fill="url(#dc-chip)" stroke="rgba(0,0,0,.25)" />
      <g fill="none" stroke="rgba(80,55,15,.55)" strokeWidth="1.2">
        <path d="M0 13h15M0 25h15M35 13h15M35 25h15M15 0v38M35 0v38" />
        <rect x="15" y="9" width="20" height="20" rx="4" />
      </g>
    </svg>
  );
}

function Contactless() {
  return (
    <svg viewBox="0 0 24 24" className="h-auto w-[6.5cqw] min-w-3.5 text-white/75" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M8.5 9.5a4 4 0 0 1 0 5" />
      <path d="M12 7a8 8 0 0 1 0 10" />
      <path d="M15.5 4.5a12 12 0 0 1 0 15" />
    </svg>
  );
}
