"use client";

// The dashboard's layouts. `MyAccountsLayout` is what the live dashboard opens on (a wide main column and a narrower
// one beside it); `OverviewLayout` below is the three-column overview the demo dashboard still uses.
//
// OverviewLayout, after the earlier reference: a wide left column (title, KPI cards, Statistics, checklist),
// a middle column (account cards, account details, activity tabs) and a right column (total balance with the money
// actions, quick actions, notifications), the two narrow columns set off by hairline dividers. Tablets: the left
// column on top, the other two side by side. Phones: one column, the most used blocks first.

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { Button, cn } from "@aetherismarkets/ui";

export function OverviewLayout({
  header,
  ai,
  kpis,
  more,
  statistic,
  checklist,
  accounts,
  activity,
  balance,
  quick,
  notifications,
}: {
  header: React.ReactNode;
  /** Ask Aetheris Markets AI: a card under the title (a compact pill on phones). */
  ai?: React.ReactNode;
  kpis?: React.ReactNode;
  /** The "Read more" control, where the KPI row used to sit. */
  more?: React.ReactNode;
  statistic?: React.ReactNode;
  checklist?: React.ReactNode;
  accounts: React.ReactNode;
  activity: React.ReactNode;
  balance: React.ReactNode;
  quick: React.ReactNode;
  notifications: React.ReactNode;
}) {
  // phones: every block is a flex item of the outer column (`max-md:contents` columns) ordered by importance
  const slot = (order: string, node: React.ReactNode) => (node ? <div className={cn("min-w-0", order)}>{node}</div> : null);
  return (
    <div className="flex flex-col gap-6 md:grid md:grid-cols-2 md:items-start md:gap-x-8 xl:items-stretch xl:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)_minmax(0,0.94fr)] xl:gap-x-0">
      <div className="flex min-w-0 flex-col gap-6 max-md:contents md:col-span-2 xl:col-span-1 xl:pe-8">
        {slot("max-md:order-1", header)}
        {slot("max-md:order-1", ai)}
        {slot("max-md:order-3", kpis)}
        {slot("max-md:order-2", more)}
        {slot("max-md:order-6", statistic)}
        {slot("max-md:order-9", checklist)}
      </div>
      <div className="flex min-w-0 flex-col gap-6 max-md:contents xl:border-s xl:border-line xl:px-8">
        {slot("max-md:order-4", accounts)}
        {slot("max-md:order-8", activity)}
      </div>
      <div className="flex min-w-0 flex-col gap-8 max-md:contents xl:border-s xl:border-line xl:ps-8">
        {slot("max-md:order-2", balance)}
        {slot("max-md:order-5", quick)}
        {slot("max-md:order-7", notifications)}
      </div>
    </div>
  );
}

/** "My Accounts": a wide main column (account card, actions, promos, Portfolio, Watchlists) and a narrower one
 *  beside it (Account details, Top gainers). Kept separate from `OverviewLayout`, which the demo dashboard still
 *  lays out in three columns. Below xl the side column follows the main one, so nothing is pushed off a phone. */
export function MyAccountsLayout({ header, main, side }: { header: React.ReactNode; main: React.ReactNode; side: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      {header}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)] xl:gap-8">
        <div className="flex min-w-0 flex-col gap-6">{main}</div>
        <div className="flex min-w-0 flex-col gap-8">{side}</div>
      </div>
    </div>
  );
}

/** Opens and closes everything the dashboard keeps below the fold. Right-aligned, so it reads as a control
 *  on the section rather than a call to action. */
export function ReadMore({ open, onToggle, labelMore, labelLess }: { open: boolean; onToggle: () => void; labelMore: string; labelLess: string }) {
  return (
    <div className="flex justify-end">
      <Button variant="surface" size="sm" onClick={onToggle} aria-expanded={open}>
        {open ? labelLess : labelMore}
        <ChevronDown className={cn("size-4 transition-transform duration-200", open && "rotate-180")} />
      </Button>
    </div>
  );
}

/** Section title for the cards below the overview. */
export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-4 mt-10 flex items-center justify-between gap-3">
      <h2 className="k-display text-[20px] font-semibold tracking-[-0.015em] sm:text-[22px]">{children}</h2>
      {action}
    </div>
  );
}
