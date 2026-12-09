"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, FlaskConical, Layers, Plus, RotateCw, ShieldCheck, TrendingUp } from "lucide-react";
import { Button, Card, CardHeader, Chip, EmptyState, KpiCard, Money, PageHeader, Reveal, Segmented, Skeleton } from "@/components/kit";
import { useT } from "@aetherismarkets/i18n/react";
import { isArchived, productOf, toUsd, useAccounts, useGroups, type EngineAccount } from "./api";
import { ArchivedAccountRow } from "./archive";
import { EngineGroupCard } from "./group-card";
import { LiveAccountCard, isPropAccount, refillsLeft } from "./ui";
import { useReadOnly } from "@/components/session";

export function AccountsError({ onRetry, message }: { onRetry: () => void; message?: string }) {
  const tt = useT();
  return (
    <Card>
      <EmptyState
        art="connectionLost"
        title={tt("accounts.error.unavailableTitle")}
        text={message ?? tt("accounts.error.unavailableText")}
        action={
          <Button variant="surface" onClick={onRetry}>
            <RotateCw /> {tt("common.retry")}
          </Button>
        }
      />
    </Card>
  );
}

export function RowsSkeleton({ n = 2 }: { n?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: n }, (_, i) => (
        <Skeleton key={i} className="aspect-[1.586/1] w-full rounded-[22px]" />
      ))}
    </div>
  );
}

/** Totals over live accounts in USD (cent accounts converted from USC). */
/** Totals of the client's own live money: prop-challenge accounts (simulated capital) are left out.
 *  Archived / closed accounts are listed apart (`archived`) and count nowhere else. */
export function liveTotals(all: EngineAccount[]) {
  const accounts = all.filter((a) => !isArchived(a));
  const live = accounts.filter((a) => a.type === "live" && !isPropAccount(a));
  return {
    live,
    demo: accounts.filter((a) => a.type === "demo"),
    archived: all.filter(isArchived),
    equity: live.reduce((s, a) => s + toUsd(a, a.equity), 0),
    balance: live.reduce((s, a) => s + toUsd(a, a.balance), 0),
    free: live.reduce((s, a) => s + toUsd(a, a.freeMargin), 0),
    profit: live.reduce((s, a) => s + toUsd(a, a.profit), 0),
    positions: accounts.reduce((s, a) => s + a.positions, 0),
  };
}

function Inner() {
  const sp = useSearchParams();
  const router = useRouter();
  const tt = useT();
  const { data, error, loading, reload } = useAccounts();
  const groups = useGroups();
  const all = data?.accounts ?? [];
  const t = liveTotals(all);
  const accounts = all.filter((a) => !isArchived(a));
  type Tab = "live" | "demo" | "archived";
  const q = sp.get("tab");
  const initialTab: Tab | null = q === "demo" || q === "live" || q === "archived" ? q : null;
  const [tab, setTabState] = React.useState<Tab | null>(initialTab);
  // default to the tab that has accounts (live first)
  const active: Tab = tab ?? (t.live.length === 0 && t.demo.length > 0 ? "demo" : "live");
  const setTab = (v: Tab) => {
    setTabState(v);
    router.replace(`/accounts?tab=${v}`, { scroll: false });
  };
  const list = active === "live" ? t.live : active === "demo" ? t.demo : t.archived;
  const refills = t.demo.reduce((s, a) => s + refillsLeft(a), 0);
  const readOnly = useReadOnly();
  // Options account types are offered only while the broker has the Options module on
  const optionsOn = false; // CFD-only platform: options account types are removed
  // cheapest first, the order the client meets them in everywhere else
  const types = (groups.data?.groups ?? []).filter((g) => optionsOn || productOf(g) !== "options").sort((a, b) => a.minDeposit - b.minDeposit || a.name.localeCompare(b.name));

  return (
    <div className="pb-16">
      <PageHeader
        title={tt("accounts.list.title")}
        subtitle={tt("accounts.list.subtitle")}
        actions={
          !readOnly && <Link href={`/accounts/new${active === "demo" ? "?type=demo" : ""}`}>
            <Button variant="ember" size="lg">
              <Plus /> {tt("accounts.list.openAccount")}
            </Button>
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label={tt("accounts.kpi.liveEquity")}
          icon={<TrendingUp />}
          value={loading ? <Skeleton className="h-8 w-32" /> : <Money value={t.equity} countUp={false} />}
          chip={t.live.length ? tt("accounts.kpi.balanceChip", { amount: `$${t.balance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` }) : tt("accounts.empty.noLive")}
          chipTone="neutral"
          href="/overview"
        />
        <KpiCard
          label={tt("accounts.label.freeMargin")}
          icon={<ShieldCheck />}
          value={loading ? <Skeleton className="h-8 w-32" /> : <Money value={t.free} countUp={false} />}
          chip={t.equity > 0 ? tt("accounts.kpi.ofEquity", { pct: ((t.free / t.equity) * 100).toFixed(1) }) : tt("accounts.kpi.liveUsd")}
          chipTone="neutral"
          delay={0.05}
        />
        <KpiCard
          label={tt("common.accounts")}
          icon={<Layers />}
          value={<span className="k-num">{loading ? "—" : accounts.length}</span>}
          footer={
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip size="sm" tone="ember">
                {tt("accounts.kpi.liveCount", { count: t.live.length })}
              </Chip>
              <Chip size="sm" tone="gold">
                {tt("accounts.kpi.demoCount", { count: t.demo.length })}
              </Chip>
              <Chip size="sm">{tt("accounts.kpi.openPositions", { count: t.positions })}</Chip>
            </div>
          }
          delay={0.1}
        />
        <KpiCard
          label={tt("accounts.kpi.demoAccounts")}
          icon={<FlaskConical />}
          value={<span className="k-num">{loading ? "—" : t.demo.length}</span>}
          footer={<span className="text-[11.5px] text-fg-2">{t.demo.length ? tt("accounts.kpi.refillsLeftToday", { count: refills }) : tt("accounts.kpi.practise")}</span>}
          delay={0.15}
        />
      </div>

      <div className="mt-4">
        <Reveal delay={0.05}>
          {error && !data ? (
            <AccountsError onRetry={reload} message={error.status === 0 || error.status >= 500 ? undefined : error.message} />
          ) : (
            <Card>
              <CardHeader
                title={tt("accounts.list.myAccounts")}
                subtitle={active === "archived" ? tt("accounts.list.archivedHint") : tt("accounts.list.liveHint")}
                action={
                  <Segmented
                    size="xs"
                    value={active}
                    onChange={setTab}
                    options={[
                      { value: "live", label: <>{tt("common.live")} <span className="text-fg-3">{t.live.length}</span></> },
                      { value: "demo", label: <>{tt("common.demo")} <span className="text-fg-3">{t.demo.length}</span></> },
                      ...(t.archived.length || active === "archived" ? [{ value: "archived" as const, label: <>{tt("accounts.tab.archived")} <span className="text-fg-3">{t.archived.length}</span></> }] : []),
                    ]}
                  />
                }
              />
              <div className="mt-4 space-y-3 px-4 pb-5 sm:px-6">
                {loading && <RowsSkeleton />}
                {!loading && list.length === 0 && active === "archived" && (
                  <EmptyState art="welcome" title={tt("accounts.archived.none")} text={tt("accounts.archived.noneText")} />
                )}
                {!loading && list.length === 0 && active !== "archived" && (
                  <EmptyState
                    art="welcome"
                    title={active === "live" ? tt("accounts.empty.noLive") : tt("accounts.empty.noDemo")}
                    text={
                      active === "live"
                        ? tt("accounts.empty.liveText")
                        : tt("accounts.empty.demoText")
                    }
                  />
                )}
                {active === "archived" ? (
                  list.map((a) => <ArchivedAccountRow key={a.login} a={a} onChanged={reload} />)
                ) : (
                  (list.length > 0 || !readOnly) && (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                      {list.map((a) => (
                        <LiveAccountCard key={a.login} a={a} onChanged={reload} />
                      ))}
                      {!readOnly && list.length > 0 && (
                        <Link
                          href={`/accounts/new?type=${active}`}
                          className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-[22px] border-2 border-dashed border-line text-[13.5px] font-medium text-fg-3 transition-colors hover:border-ember/40 hover:bg-ember-soft hover:text-ember"
                        >
                          <span className="grid size-12 place-items-center rounded-full bg-ember text-[var(--k-on-ember)] shadow-[0_10px_24px_-10px_var(--k-ember)]">
                            <Plus className="size-5" />
                          </span>
                          {active === "demo" ? tt("accounts.list.openNewDemo") : tt("accounts.list.openNewLive")}
                        </Link>
                      )}
                    </div>
                  )
                )}
                {!readOnly && active !== "archived" && list.length === 0 && !loading && (
                  <Link
                    href={`/accounts/new?type=${active}`}
                    className="flex items-center justify-center gap-2 rounded-[14px] border border-dashed border-line py-4 text-[13.5px] text-fg-3 transition-colors hover:border-ember/40 hover:bg-ember-soft hover:text-ember"
                  >
                    <Plus className="size-4" /> {active === "demo" ? tt("accounts.list.openNewDemo") : tt("accounts.list.openNewLive")}
                  </Link>
                )}
              </div>
            </Card>
          )}
        </Reveal>
      </div>

      {!readOnly && types.length > 0 && (
        <Reveal delay={0.1} className="mt-4 block">
          <Card>
            <CardHeader
              title={tt("accounts.types.title")}
              subtitle={tt("accounts.types.subtitle")}
              action={
                <Link href="/accounts/new" className="hidden sm:block">
                  <Button size="sm" variant="surface">
                    {tt("accounts.list.openAccount")} <ArrowRight className="rtl:-scale-x-100" />
                  </Button>
                </Link>
              }
            />
            <div className="grid grid-cols-1 gap-4 px-4 pb-6 pt-4 sm:grid-cols-2 sm:px-6 xl:grid-cols-4">
              {types.map((g) => (
                <Link key={g.code} href={`/accounts/new?group=${encodeURIComponent(g.code)}`} className="block">
                  <EngineGroupCard g={g} compact />
                </Link>
              ))}
            </div>
            <div className="border-t border-line px-6 py-4 text-[12.5px] text-fg-3">
              {tt("accounts.types.footer")}
            </div>
          </Card>
        </Reveal>
      )}
    </div>
  );
}

export function LiveAccountsPage() {
  return (
    <React.Suspense fallback={null}>
      <Inner />
    </React.Suspense>
  );
}
