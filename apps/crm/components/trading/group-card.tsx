"use client";

import { Check } from "lucide-react";
import { Chip, cn } from "@/components/kit";
import { useT } from "@aetherismarkets/i18n/react";
import type { T } from "@aetherismarkets/i18n";
import { modeLabel, productOf, type EngineGroup } from "./api";
import { DebitCard } from "./debit-card";

const PHOTO: Record<string, string> = {
  standard: "finance",
  pro: "trading-screen",
  "pro-netting": "charts",
  ecn: "analytics",
  cent: "money",
  vip: "skyscrapers",
  prop: "trader",
};

export const groupPhoto = (g: Pick<EngineGroup, "code" | "product">) => `/assets/photos/${PHOTO[g.code] ?? (productOf(g) === "options" ? "charts" : "stock-market")}.jpg`;

/** Pricing model from the group's commercial terms. */
export const spreadType = (g: Pick<EngineGroup, "commissionPerLot">, t: T) => (g.commissionPerLot > 0 ? t("accounts.pricing.rawPlusCommission") : t("accounts.pricing.allIn"));

export const commissionText = (g: Pick<EngineGroup, "commissionPerLot">, t: T) => (g.commissionPerLot > 0 ? t("accounts.unit.perLot", { amount: `$${g.commissionPerLot.toFixed(2).replace(/\.00$/, "")}` }) : t("common.none"));

export const maxLeverage = (g: Pick<EngineGroup, "leverages">) => (g.leverages.length ? Math.max(...g.leverages) : 0);

export function groupFeatures(g: EngineGroup, t: T) {
  if (productOf(g) === "options") return [t("accounts.product.optionsText"), t("accounts.product.optionsPoint1"), t("accounts.product.optionsPoint2"), t("accounts.feature.marginCall", { marginCall: g.marginCallPct, stopOut: g.stopOutPct })];
  return [
    spreadType(g, t),
    g.mode === "hedging" ? t("accounts.feature.hedging") : t("accounts.feature.netting"),
    t("accounts.feature.marginCall", { marginCall: g.marginCallPct, stopOut: g.stopOutPct }),
    g.cent ? t("accounts.feature.cent") : g.swapFree ? t("accounts.feature.swapFree") : t("accounts.feature.nbp"),
  ];
}

export function EngineGroupCard({
  g,
  selected,
  onSelect,
  used,
  kind,
  compact,
}: {
  g: EngineGroup;
  selected?: boolean;
  onSelect?: () => void;
  /** accounts of this kind the client already holds in the group (D23) */
  used?: number;
  kind?: "live" | "demo";
  compact?: boolean;
}) {
  const t = useT();
  const full = used !== undefined && used >= g.maxAccountsPerUser;
  // Options account types: what they trade instead of a pricing model, and no leverage (option margin ignores it)
  const options = productOf(g) === "options";
  const Comp = onSelect ? "button" : "div";
  return (
    <Comp
      type={onSelect ? "button" : undefined}
      onClick={full ? undefined : onSelect}
      disabled={onSelect ? full : undefined}
      aria-pressed={onSelect ? !!selected : undefined}
      className={cn(
        "k-dc-hover group relative flex h-full w-full flex-col overflow-hidden rounded-[22px] border text-start transition-colors duration-200",
        selected ? "border-ember/60 bg-surface shadow-[0_0_0_4px_color-mix(in_oklab,var(--k-ember)_12%,transparent)]" : "k-card hover:border-[var(--k-border-top)]",
        full && "cursor-not-allowed opacity-55",
      )}
    >
      <div className="p-3 pb-0">
        <DebitCard
          tier={g.code}
          name={g.name}
          badge={
            <>
              {t.dyn(`accounts.mode.${g.mode}`, modeLabel(g.mode))}
              {g.cent && " · USC"}
            </>
          }
          number="•••• •••• ••••"
          primary={{ label: t("accounts.label.minDeposit"), value: g.minDeposit > 0 ? `$${g.minDeposit.toLocaleString("en-US")}` : t("common.none") }}
          secondary={options ? undefined : { label: t("accounts.label.maxLeverage"), value: `1:${maxLeverage(g).toLocaleString("en-US")}` }}
          selected={selected}
        />
      </div>
      <div className="flex flex-1 flex-col px-4 pb-4 pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 truncate text-[12.5px] leading-snug text-fg-2">{options ? t("accounts.product.optionsText") : spreadType(g, t)}</p>
          {selected && (
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ember text-white">
              <Check className="size-3.5" />
            </span>
          )}
        </div>
        <div className="mt-3 grid grid-cols-3 divide-x divide-line rounded-xl border border-line bg-surface-2 rtl:divide-x-reverse">
          {options ? <Spec label={t("accounts.label.product")} value={t("accounts.product.options")} /> : <Spec label={t("accounts.label.commission")} value={commissionText(g, t)} />}
          <Spec label={t("accounts.label.stopOut")} value={`${g.stopOutPct}%`} />
          <Spec label={t("common.currency")} value={g.cent ? "USC" : "USD"} />
        </div>
        {!compact && (
          <ul className="mt-3 space-y-1.5">
            {groupFeatures(g, t).slice(1).map((f) => (
              <li key={f} className="flex items-start gap-2 text-[12px] leading-snug text-fg-2">
                <Check className="mt-0.5 size-3 shrink-0 text-gold" /> {f}
              </li>
            ))}
          </ul>
        )}
        {used !== undefined && (
          <div className="mt-auto pt-3">
            <Chip size="sm" tone={full ? "warn" : "neutral"}>
              {full ? t.dyn(`accounts.groupCard.limitReached.${kind ?? "any"}`, undefined, { max: g.maxAccountsPerUser }) : t.dyn(`accounts.groupCard.used.${kind ?? "any"}`, undefined, { used, max: g.maxAccountsPerUser })}
            </Chip>
          </div>
        )}
      </div>
    </Comp>
  );
}

function Spec({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 px-2.5 py-2">
      <div className="truncate text-[11px] text-fg-3">{label}</div>
      <div className="k-num mt-0.5 truncate text-[13px] font-semibold text-fg">{value}</div>
    </div>
  );
}
