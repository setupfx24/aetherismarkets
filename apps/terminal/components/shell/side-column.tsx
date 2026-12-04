"use client";

// The right-hand column of the desktop terminal: the docked Order ticket (the tab it opens on), Instruments
// (search, asset classes, Symbol · Bid · Ask · Daily change), the Order book and its Ticks / Trades, and, when
// chosen in the Layout menu, the Navigator. Collapses to a slim edge button; in Full chart mode it slides in over
// the chart.
//
// The ticket follows the active chart tab, so switching instrument switches what you are about to trade - the
// same thing the chart's Buy / Sell box and the New order popup do, all three sharing `OrderTicket`.
import * as React from "react";
import dynamic from "next/dynamic";
import { ChevronsRight } from "lucide-react";
import { useT } from "@aetherismarkets/i18n/react";
import { useTerminal, type SideTab } from "@/lib/store";
import { PanelTabs } from "@/components/ui/panel";
import { IconButton } from "@/components/ui/kit";
import { InstrumentsPanel } from "@/components/market/instruments";
import { Navigator } from "@/components/market/navigator";
import { OrderTicket } from "@/components/order/order-ticket";
import { showSide } from "./commands";

// the options column: its own chunk, like the rest of the options workspace
const OptionsSide = dynamic(() => import("@/components/options/side").then((m) => m.OptionsSide), { ssr: false, loading: () => <div className="h-full animate-pulse" /> });
const OptionsTradesLabel = dynamic(() => import("@/components/options/side").then((m) => m.OptionsTradesLabel), { ssr: false, loading: () => <span>…</span> });

export function SideColumn({ options, onClose }: { options: boolean; onClose: () => void }) {
  const T = useTerminal();
  const t = useT();
  // A workspace saved while the CFD column still had Order book / Ticks - or the Scalper preset as it used to be -
  // can still ask for a tab that is no longer there; it opens on the ticket instead of on nothing.
  const saved = T.ws.side;
  const side: SideTab = options && saved === "navigator" ? "instruments" : !options && (saved === "book" || saved === "ticks") ? "order" : saved;
  const tabs: { value: SideTab; label: React.ReactNode }[] = [
    // options accounts trade from their own ticket popup, so the docked one is a CFD tab
    ...(options ? [] : [{ value: "order" as const, label: t("desk.side.order") }]),
    { value: "instruments", label: options ? t("trader.opt.inst.title") : t("desk.side.instruments") },
    // the book and the tape belong to options, which trades off a real book; a CFD account trades against the
    // house, so its column is the ticket and the instrument list
    ...(options ? [{ value: "book" as const, label: t("desk.ob.title") }, { value: "ticks" as const, label: <OptionsTradesLabel /> }] : []),
    ...(!options && side === "navigator" ? [{ value: "navigator" as const, label: t("desk.panel.navigator") }] : []),
  ];
  return (
    <section data-tour="column" aria-label={t("desk.side.title")} className="t-glass flex h-full min-h-0 flex-col overflow-hidden rounded-[14px] border border-line">
      <header className="flex h-10 shrink-0 items-center gap-1 px-1.5">
        <PanelTabs<SideTab> value={side} onChange={(v) => showSide(T, v)} tabs={tabs} className="min-w-0 flex-1" />
        <IconButton label={t("desk.side.hide")} shortcut="Ctrl+M" onClick={onClose}>
          <ChevronsRight className="rtl:-scale-x-100" />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1">
        {options ? (
          <OptionsSide tab={side === "navigator" || side === "order" ? "instruments" : side} />
        ) : side === "order" ? (
          <div className="h-full overflow-y-auto p-3">
            <OrderTicket key={T.activeSymbol} symbol={T.activeSymbol} variant="panel" />
          </div>
        ) : side === "instruments" ? (
          <InstrumentsPanel />
        ) : (
          <Navigator />
        )}
      </div>
    </section>
  );
}
