"use client";

import { ChartNoAxesColumn } from "lucide-react";
import { useQuote } from "@aetherismarkets/ui";
import { useT } from "@aetherismarkets/i18n/react";

/** Over an empty chart: the price service has nothing for this market (its provider is down or not connected). */
export function NoPriceNote({ symbol }: { symbol: string }) {
  const t = useT();
  if (!useQuote(symbol).missing) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[5] grid place-items-center p-6 text-center" role="status">
      <div>
        <ChartNoAxesColumn className="mx-auto size-6 text-fg-3" aria-hidden />
        <p className="mt-2 text-[13px] font-medium text-fg-2">{symbol}</p>
        <p className="mt-0.5 text-[12.5px] text-fg-3">{t("desk.side.noPrice")}</p>
      </div>
    </div>
  );
}
