"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  ArrowUpRight,
  Award,
  BadgeCheck,
  CandlestickChart,
  Coins,
  Copy,
  Gift,
  IdCard,
  Layers,
  LifeBuoy,
  Mail,
  Plus,
  UserRound,
  Wallet,
} from "lucide-react";
import { Button, Card, CardHeader, Chip, CoinIcon, MarketSessions, PageHeader, Reveal, cn, useQuotes } from "@/components/kit";
import { INSTRUMENTS, isMarketOpen } from "@aetherismarkets/mock";
import { KYC_CHIP, useReadOnly, useSession, type SessionUser } from "@/components/session";
import { FeedGuard } from "@/components/feed-guard";
import { SUPPORT_EMAIL, TERMINAL_URL } from "@/lib/live";
import { curOf, fmtAmount, fmtPrice, isArchived, serverOf, useAccounts, usePoll, type AccountDetail, type EngineAccount, type EnginePosition } from "@/components/trading/api";
import { TradeSymbolAvatar, symbolLabel } from "@/components/trading/instrument";
import { liveTotals } from "@/components/trading/accounts-page";
import { AccountActions, FundButton, RefillButton, TradeButton, isPropAccount } from "@/components/trading/ui";
import { usePartner, type Dashboard as PartnerDashboard } from "@/components/partner/live/api";
import { useWalletFunded, walletStep } from "@/components/wallet-live/onboarding";
import { fmt, useWallet, type ActivityItem, type Page, type WalletConfig } from "@/components/wallet-live/api";
import { KIND_LABEL } from "@/components/wallet-live/ui";
import { useGrowth, type Rewards } from "@/components/growth/api";
import { DashboardBanners } from "@/components/growth/banner-slot";
import { BonusSteps } from "@/components/growth/bonus-steps";
import { TurnoverPanel } from "@/components/wallet-live/turnover";
import { UpdatesSection } from "@/components/growth/updates";
import { LiveCalendarCard, LiveNewsCard, LiveWorldCard } from "@/components/news-live/dashboard";
import { Trans, useFormat, useT } from "@aetherismarkets/i18n/react";
import { AccountsPanel, type CardAccount } from "@/components/dashboard/home/accounts-panel";
import { BalancePanel, QuickActions } from "@/components/dashboard/home/balance-panel";
import { ActivityTabs, ChecklistCard, type ListRowItem } from "@/components/dashboard/home/list-cards";
import {
  ACTION_BUTTON_CLASS,
  AccountActionRow,
  AccountDetailsPanel,
  AccountHero,
  AccountHeroFallback,
  AccountHeroSkeleton,
  PORTFOLIO_REFRESH_SECONDS,
  PortfolioPanel,
  PromoCards,
  type AccountFigures,
  type HeroAccount,
  type PositionRow,
  type Promo,
} from "@/components/dashboard/home/my-accounts";
import { WatchlistsPanel } from "@/components/dashboard/home/watchlists";
import { NotificationsPanel, type Prompt } from "@/components/dashboard/home/notifications-panel";
import { MyAccountsLayout, ReadMore, SectionTitle } from "@/components/dashboard/home/overview";
import { RANGE_DAYS, StatisticCard, type StatMode, type StatRange } from "@/components/dashboard/home/statistic-card";
import type { TrendPoint } from "@/components/dashboard/home/trend-chart";
import { useModule, usePageOn } from "@/components/tenant-config";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "morning" : h < 18 ? "afternoon" : "evening";
}

export function clientId(id: number) {
  return `KL-${String(id).padStart(6, "0")}`;
}

type T = ReturnType<typeof useT>;
type F = ReturnType<typeof useFormat>;

function fmtDate(iso: string, f: F) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : f.date(d);
}

/* ------------------------------------------------------------------ */
/* Getting started: every step is driven by the real client record     */
/* ------------------------------------------------------------------ */

type StepState = "done" | "todo" | "review" | "rejected" | "soon";
type Step = { key: string; icon: React.ReactNode; title: string; text: string; state: StepState; href?: string };

/** The "Verify your identity" step from the real KYC status (users.kyc_status + the latest case). */
function kycStep(me: SessionUser, t: T): { state: StepState; text: string } {
  if (me.kyc_status === "verified") return { state: "done", text: t("dashboard.steps.kyc.verified") };
  switch (me.kyc_case_status) {
    case "more_info":
      return { state: "todo", text: t("dashboard.steps.kyc.moreInfo") };
    case "submitted":
    case "in_review":
      return { state: "review", text: t("dashboard.steps.kyc.review") };
    case "draft":
      return { state: "todo", text: t("dashboard.steps.kyc.draft") };
    case "rejected":
      return { state: "rejected", text: t("dashboard.steps.kyc.rejected") };
  }
  if (me.kyc_status === "pending") return { state: "review", text: t("dashboard.steps.kyc.review") };
  if (me.kyc_status === "rejected") return { state: "rejected", text: t("dashboard.steps.kyc.rejected") };
  return { state: "todo", text: t("dashboard.steps.kyc.todo") };
}

function steps(me: SessionUser, accounts: EngineAccount[] | null, t: T, f: F): Step[] {
  const live = accounts?.filter((a) => a.type === "live").length ?? 0;
  const demo = accounts?.filter((a) => a.type === "demo").length ?? 0;
  const opened = live + demo > 0;
  return [
    { key: "account", icon: <UserRound />, title: t("dashboard.steps.account.title"), text: t("dashboard.steps.account.text", { date: fmtDate(me.created_at, f) }), state: "done" },
    {
      key: "email",
      icon: <Mail />,
      title: t("dashboard.steps.email.title"),
      text: me.email_verified ? t("dashboard.steps.email.verified", { email: me.email }) : t("dashboard.steps.email.confirm", { email: me.email }),
      state: me.email_verified ? "done" : "todo",
    },
    { key: "kyc", icon: <IdCard />, title: t("dashboard.steps.kyc.title"), ...kycStep(me, t), href: "/profile/verification" },
    {
      key: "account-open",
      icon: <Layers />,
      title: t("dashboard.steps.accountOpen.title"),
      text: opened ? t("dashboard.steps.accountOpen.opened", { live, demo, count: live + demo }) : t("dashboard.steps.accountOpen.todo"),
      state: opened ? "done" : "todo",
      href: opened ? "/accounts" : "/accounts/new",
    },
    { key: "wallet", icon: <Wallet />, title: t("dashboard.steps.wallet.title"), text: t("dashboard.steps.wallet.text"), state: "soon", href: "/wallet" },
  ];
}

const STATE_CHIP: Record<StepState, { tone: "up" | "warn" | "down" | "neutral" | "ember"; label: string }> = {
  done: { tone: "up", label: "Done" },
  todo: { tone: "ember", label: "To do" },
  review: { tone: "warn", label: "In review" },
  rejected: { tone: "down", label: "Rejected" },
  soon: { tone: "neutral", label: "Not started" },
};

const STEP_TONE: Record<string, ListRowItem["tone"]> = { account: "accent", email: "sky", kyc: "amber", "account-open": "lavender", wallet: "mint" };

/* ------------------------------------------------------------------ */
/* Statistics: equity curve from the reports service                   */
/* ------------------------------------------------------------------ */

type Curve = { day: string; balance: number; equity: number; flow: number }[];

function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const curveCache = new Map<number, Promise<Curve | null>>();

/** Daily equity / balance / net deposits of the live accounts over the last `days` days (cached per tab). */
function loadCurve(days: number): Promise<Curve | null> {
  let p = curveCache.get(days);
  if (!p) {
    const to = new Date();
    to.setDate(to.getDate() + 1);
    const from = new Date();
    from.setDate(from.getDate() - days + 1);
    p = fetch(`/api/reports/analytics?login=all&from=${isoDay(from)}&to=${isoDay(to)}`, { cache: "no-store" })
      .then(async (r) => (r.ok ? (((await r.json()) as { curve?: { points?: Curve } }).curve?.points ?? []) : null))
      .catch(() => null);
    curveCache.set(days, p);
    // a failed or stale answer is fetched again next time
    void p.then((v) => setTimeout(() => curveCache.delete(days), v ? 60_000 : 0));
  }
  return p;
}

function useCurve(days: number) {
  const [v, setV] = React.useState<{ days: number; curve: Curve | null } | null>(null);
  React.useEffect(() => {
    let alive = true;
    void loadCurve(days).then((curve) => alive && setV({ days, curve }));
    return () => {
      alive = false;
    };
  }, [days]);
  return v && v.days === days ? { curve: v.curve, loading: false } : { curve: null, loading: true };
}

/** This period and the one before it; P&L is cumulative from the start of each period, net of deposits / withdrawals. */
function toSeries(curve: Curve, n: number, mode: StatMode, range: StatRange) {
  const cut = new Date();
  cut.setDate(cut.getDate() - n + 1);
  const from = isoDay(cut);
  const cur = curve.filter((p) => p.day >= from);
  const prev = curve.filter((p) => p.day < from).slice(-n);
  const val = (xs: Curve) => {
    if (mode === "equity") return xs.map((p) => p.equity);
    let acc = 0;
    return xs.map((p, i) => (i === 0 ? 0 : ((acc += p.equity - xs[i - 1]!.equity - p.flow), acc)));
  };
  const step = range === "year" ? 7 : 1;
  const keep = (_: unknown, i: number, xs: unknown[]) => i % step === 0 || i === xs.length - 1;
  const cv = val(cur);
  const points: TrendPoint[] = cur.map((p, i) => ({ t: new Date(`${p.day}T12:00:00`).getTime(), v: cv[i]! })).filter(keep);
  const compare = prev.length > 1 ? val(prev).filter(keep) : null;
  return { points, compare };
}

/* ------------------------------------------------------------------ */
/* Cards below the overview                                            */
/* ------------------------------------------------------------------ */

function AccountCard() {
  const me = useSession();
  const t = useT();
  const f = useFormat();
  const kyc = KYC_CHIP[me.kyc_status];
  const rows: [string, React.ReactNode][] = [
    [t("dashboard.account.clientId"), <span key="id" className="font-mono" dir="ltr">{clientId(me.id)}</span>],
    [t("common.email"), <span key="e" className="truncate">{me.email}</span>],
    [t("dashboard.account.emailStatus"), me.email_verified ? <Chip key="ev" size="sm" tone="up">{t("common.verified")}</Chip> : <Chip key="ev" size="sm" tone="warn">{t("dashboard.account.notVerified")}</Chip>],
    [t("dashboard.account.identity"), <Chip key="k" size="sm" tone={kyc.tone} dot>{t.dyn(`shell.kyc.${me.kyc_status}`, kyc.label)}</Chip>],
    [t("dashboard.account.memberSince"), <span key="m" className="k-num">{fmtDate(me.created_at, f)}</span>],
  ];
  return (
    <Card className="h-full">
      <CardHeader
        title={t("dashboard.account.title")}
        icon={<UserRound />}
        action={
          <Link href="/profile">
            <Button size="sm" variant="surface">
              {t("dashboard.account.profile")}
            </Button>
          </Link>
        }
      />
      <div className="mt-2 divide-y divide-line px-5 pb-3 sm:px-6">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-4 py-3 text-[13px]">
            <span className="shrink-0 text-fg-3">{k}</span>
            <span className="min-w-0 truncate text-end font-semibold text-fg">{v}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function TraderBanner() {
  const t = useT();
  return (
    <Card className="k-card-hot relative h-full overflow-hidden">
      <div className="relative flex h-full flex-col justify-between gap-5 p-6 sm:p-7">
        <div className="max-w-xl">
          <Chip tone="ember" className="mb-3">
            <CandlestickChart className="size-3.5" /> {t("dashboard.trader.chip")}
          </Chip>
          <h3 className="k-display text-[24px] font-normal tracking-[-0.03em] sm:text-[28px]">Aetheris Trader</h3>
          <p className="mt-2 text-sm text-fg-2">{t("dashboard.trader.text", { count: INSTRUMENTS.length })}</p>
        </div>
        <a href={TERMINAL_URL} target="_blank" rel="noopener" className="shrink-0 self-start">
          <Button variant="ink" size="lg">
            {t("dashboard.launchTrader")} <ArrowUpRight className="rtl:-scale-x-100" />
          </Button>
        </a>
      </div>
    </Card>
  );
}

function SessionsCard() {
  const t = useT();
  const open = INSTRUMENTS.filter((i) => isMarketOpen(i.symbol)).length;
  return (
    <Card className="h-full">
      <CardHeader title={t("dashboard.sessions.title")} action={<Chip size="sm">{t("dashboard.sessions.open", { open, total: INSTRUMENTS.length })}</Chip>} />
      <div className="px-5 pb-6 pt-4 sm:px-6">
        <MarketSessions />
      </div>
    </Card>
  );
}

function HeatmapCard() {
  const t = useT();
  const qs = useQuotes(INSTRUMENTS.map((i) => i.symbol));
  const sorted = [...INSTRUMENTS].sort((a, b) => (qs[b.symbol]?.change ?? 0) - (qs[a.symbol]?.change ?? 0));
  const up = INSTRUMENTS.filter((i) => (qs[i.symbol]?.change ?? 0) >= 0).length;
  return (
    <Card className="flex h-full flex-col">
      <CardHeader
        title={t("dashboard.heatmap.title")}
        subtitle={t("dashboard.heatmap.subtitle")}
        action={
          <>
            <Chip tone="up" className="hidden sm:inline-flex">
              {t("dashboard.heatmap.up", { count: up })}
            </Chip>
            <Chip tone="down" className="hidden sm:inline-flex">
              {t("dashboard.heatmap.down", { count: INSTRUMENTS.length - up })}
            </Chip>
            <Link href="/markets">
              <Button size="sm" variant="surface">
                {t("dashboard.heatmap.allMarkets")}
              </Button>
            </Link>
          </>
        }
      />
      <div className="grid grid-cols-3 content-start gap-2 px-4 pb-5 pt-4 sm:grid-cols-5 sm:px-6 md:grid-cols-6 lg:grid-cols-9 xl:grid-cols-5 2xl:grid-cols-6">
        {sorted.map((i) => {
          const ch = qs[i.symbol]?.change ?? 0;
          const a = Math.min(1, Math.abs(ch) / 3);
          const open = isMarketOpen(i.symbol);
          return (
            <Link
              key={i.symbol}
              href="/markets"
              title={open ? t("dashboard.heatmap.tipOpen", { symbol: i.symbol }) : t("dashboard.heatmap.tipClosed", { symbol: i.symbol })}
              className="rounded-[14px] px-3 py-2.5 transition-transform hover:-translate-y-0.5"
              style={{ background: `color-mix(in oklab, ${ch >= 0 ? "var(--k-up)" : "var(--k-down)"} ${Math.round(8 + a * 48)}%, var(--k-surface-2))` }}
            >
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[12.5px] font-bold text-fg">{i.symbol}</span>
                <span className={cn("size-1.5 shrink-0 rounded-full", open ? "bg-up" : "border border-fg-3")} />
              </div>
              <div className={cn("k-num mt-0.5 text-[12px] font-semibold", a > 0.55 ? "text-fg" : ch >= 0 ? "text-up" : "text-down")}>
                <span dir="ltr">
                  {ch >= 0 ? "+" : ""}
                  {ch.toFixed(2)}%
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </Card>
  );
}

function SupportCard() {
  const t = useT();
  const copy = () => {
    navigator.clipboard?.writeText(SUPPORT_EMAIL).then(
      () => toast.success(t("dashboard.support.copied")),
      () => toast.error(t("dashboard.support.copyFailed")),
    );
  };
  return (
    <Card className="flex h-full flex-col gap-4 px-5 py-5 sm:px-6 md:flex-row md:items-center">
      <span className="k-tile k-tile-lavender size-12 shrink-0 rounded-[15px] [&_svg]:size-5">
        <LifeBuoy />
      </span>
      <div className="min-w-0 flex-1">
        <div className="k-display text-[16px] font-bold">{t("dashboard.support.title")}</div>
        <div className="mt-0.5 text-[13px] text-fg-2">
          <Trans k="dashboard.support.text" vars={{ email: SUPPORT_EMAIL }} tags={{ mail: (c) => <span className="font-mono text-fg" dir="ltr">{c}</span> }} />
        </div>
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="surface" onClick={copy}>
          <Copy /> {t("common.copy")}
        </Button>
        <a href={`mailto:${SUPPORT_EMAIL}`}>
          <Button size="sm" variant="ember">
            <Mail /> {t("dashboard.support.emailSupport")}
          </Button>
        </a>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */

function toCard(a: EngineAccount, t: T): CardAccount {
  return {
    login: String(a.login),
    type: a.type,
    prop: isPropAccount(a),
    title: `${a.groupName} · ${t.dyn(`accounts.mode.${a.mode}`, a.mode)}`,
    name: a.name || null,
    currency: curOf(a),
    cent: a.cent,
    balance: a.balance,
    equity: a.equity,
    freeMargin: a.freeMargin,
    marginLevel: a.marginLevel,
    leverage: a.leverage,
    server: serverOf(a),
    positions: a.positions,
  };
}

/** The wide account card's fields. "USC" is the code of a cent account, whatever currency the engine reports. */
function toHero(a: EngineAccount): HeroAccount {
  return {
    login: String(a.login),
    type: a.type,
    prop: isPropAccount(a),
    code: a.cent || a.currency === "USC" ? "USC" : a.currency,
    cur: curOf(a),
    plan: a.groupName,
    group: a.group,
    server: serverOf(a),
    balance: a.balance,
    profit: a.profit,
  };
}

function toFigures(a: EngineAccount): AccountFigures {
  return { cur: curOf(a), profit: a.profit, balance: a.balance, margin: a.margin, freeMargin: a.freeMargin, marginLevel: a.marginLevel, credit: a.credit, leverage: a.leverage };
}

function toPositionRows(positions: EnginePosition[], cur: string, t: T): PositionRow[] {
  return positions.slice(0, 5).map((p) => ({
    key: String(p.ticket),
    icon: <TradeSymbolAvatar symbol={p.symbol} size={26} />,
    title: symbolLabel(t, p.symbol, p.option),
    sub: `${fmtPrice(p.openPrice)} → ${fmtPrice(p.currentPrice)} · #${p.ticket}`,
    side: { label: `${p.side === "buy" ? t("accountDetail.side.buy") : t("accountDetail.side.sell")} ${p.volume}`, buy: p.side === "buy" },
    value: fmtAmount(p.profit, cur, true),
    profit: p.profit,
  }));
}

const ACTIVITY_ICON: Record<string, { icon: React.ReactNode; tone: ListRowItem["tone"] }> = {
  deposit: { icon: <ArrowDownToLine />, tone: "mint" },
  withdrawal: { icon: <ArrowUpFromLine />, tone: "coral" },
  transfer: { icon: <ArrowLeftRight className="rtl:-scale-x-100" />, tone: "lavender" },
  other: { icon: <Coins />, tone: "amber" },
};

/** Live builds: only data that is real for this client — their record, accounts, wallet, live prices, real links.
 *  The page opens on "My Accounts" (the selected account's card, its money actions, the promos, Portfolio and
 *  Watchlists, with Account details and Top gainers beside them); everything else the dashboard offers stays one
 *  "Read more" away rather than being dropped. */
export function LiveDashboard({ movers }: { movers: React.ReactNode }) {
  const me = useSession();
  const t = useT();
  const f = useFormat();
  const readOnly = useReadOnly();
  // modules the broker switched off (D112) leave no trace here: their KPIs, rows, actions and cards go, and their data
  // isn't fetched
  const pageOn = usePageOn();
  const walletOn = useModule("wallet");
  const rewardsOn = useModule("rewards");
  const newsOn = useModule("news");
  const calendarOn = useModule("calendar");
  const supportOn = useModule("support");
  // Ask Aetheris Markets AI is answered by the support chat's bot
  const acc = useAccounts(10000);
  // Archived / closed accounts live on the Accounts page's Archived tab only.
  const accounts = React.useMemo(() => acc.data?.accounts.filter((a) => !isArchived(a)) ?? null, [acc.data]);
  const totals = liveTotals(accounts ?? []);
  const wallet = useWalletFunded(walletOn);
  const usdt = wallet?.balances.find((b) => b.currency === "USDT");
  const walletTotal = usdt ? Number(usdt.available) + Number(usdt.locked) : wallet ? 0 : null;
  const rewards = useGrowth<Rewards>(rewardsOn ? "rewards" : null);
  const activity = useWallet<Page<ActivityItem>>(walletOn ? "activity?limit=5" : null, 30000);
  const cfg = useWallet<WalletConfig>(walletOn ? "config" : null);
  const [hour, setHour] = React.useState<string>("welcome");
  React.useEffect(() => setHour(greeting()), []);

  // Statistics card
  const [mode, setMode] = React.useState<StatMode>("equity");
  // everything the page keeps below the fold, behind "Read more"
  const [more, setMore] = React.useState(false);
  const [range, setRange] = React.useState<StatRange>("month");
  const n = RANGE_DAYS[range];
  const chart = useCurve(2 * n);
  const week = useCurve(14);
  const series = React.useMemo(() => (chart.curve && chart.curve.length > 1 ? toSeries(chart.curve, n, mode, range) : null), [chart.curve, n, mode, range]);

  // today's P&L: today's equity move net of deposits / withdrawals (reports), else the floating P&L of the live accounts
  const wk = week.curve;
  const today = wk && wk.length > 1 ? wk[wk.length - 1]!.equity - wk[wk.length - 2]!.equity - wk[wk.length - 1]!.flow : null;
  const todayBase = wk && wk.length > 1 ? wk[wk.length - 2]!.equity : 0;
  const todayPct = today !== null && todayBase > 0 ? (today / todayBase) * 100 : null;

  // carousel: live first, then demo, then prop
  const ordered = React.useMemo(() => [...totals.live, ...totals.demo, ...(accounts ?? []).filter((a) => isPropAccount(a))], [accounts, totals.live, totals.demo]);
  const cards = React.useMemo(() => (accounts ? ordered.slice(0, 8).map((a) => toCard(a, t)) : null), [accounts, ordered, t]);

  // "My Accounts" is about one account at a time: the client's pick from the card's menu, else the first live one
  const [sel, setSel] = React.useState<string | null>(null);
  const selected = React.useMemo<EngineAccount | null>(() => ordered.find((a) => String(a.login) === sel) ?? ordered[0] ?? null, [ordered, sel]);
  const heroes = React.useMemo(() => ordered.map(toHero), [ordered]);
  // that account's open positions, refetched on the interval the Portfolio panel advertises
  const detail = usePoll<AccountDetail>(selected ? `accounts/${selected.login}` : null, PORTFOLIO_REFRESH_SECONDS * 1000);
  // while a switch is in flight the answer still belongs to the previous account: show the skeleton, not its positions
  const fresh = selected && detail.data && detail.data.account.login === selected.login ? { a: selected, d: detail.data } : null;
  const positions = fresh ? toPositionRows(fresh.d.positions, curOf(fresh.a), t) : null;

  // Promo cards: each one goes when its module is off. Only the rewarded-referral count needs the partner dashboard,
  // so it isn't fetched unless that card is shown.
  const ibOn = pageOn("/partner/links");
  const partner = usePartner<PartnerDashboard>(ibOn && rewardsOn ? "" : null);
  const promos: Promo[] = [];
  if (ibOn) promos.push({ key: "refer", href: "/partner/links", title: t("dashboard.home.referTitle"), text: t("dashboard.home.referText") });
  if (rewardsOn)
    promos.push({
      key: "rewards",
      href: "/rewards",
      title: t("dashboard.home.rewardsTitle"),
      text: partner.data ? t("dashboard.home.rewardsReferrals", { count: partner.data.counts.funded }) : t("dashboard.home.rewardsText"),
    });

  const list = steps(me, accounts, t, f)
    .filter((s) => walletOn || s.key !== "wallet")
    .map((s) => (s.key === "wallet" ? walletStep(wallet, t) : s));
  const done = list.filter((s) => s.state === "done").length;
  const checklist: ListRowItem[] = list.map((s) => {
    const chip = STATE_CHIP[s.state];
    return {
      key: s.key,
      icon: s.icon,
      tone: STEP_TONE[s.key] ?? "accent",
      title: s.title,
      sub: s.text,
      done: s.state === "done",
      href: s.href,
      status: s.state === "todo" && s.href ? undefined : { label: t.dyn(`dashboard.steps.state.${s.state}`, chip.label), tone: chip.tone },
      action: s.state === "todo" && s.href && !readOnly ? { label: t("common.continue"), href: s.href } : undefined,
    };
  });

  const kyc = kycStep(me, t);
  const prompts: Prompt[] = [];
  if (!readOnly && kyc.state !== "done")
    prompts.push({ id: `kyc-${kyc.state}`, title: t("dashboard.steps.kyc.title"), text: kyc.text, icon: <IdCard />, tone: kyc.state === "rejected" ? "coral" : "amber", action: { label: kyc.state === "review" ? t("common.details") : t("dashboard.home.verifyNow"), href: "/profile/verification" } });
  if (!readOnly && wallet && walletTotal === 0 && !wallet.pending_deposits.length)
    prompts.push({ id: "fund", title: t("dashboard.home.fundTitle"), text: t("dashboard.home.fundText"), icon: <Wallet />, tone: "mint", action: { label: t("dashboard.home.depositNow"), href: "/wallet/deposit" } });

  const r = rewards.data;
  const historyRows: ListRowItem[] | null = activity.data
    ? activity.data.items.map((x) => {
        const ic = ACTIVITY_ICON[x.type] ?? ACTIVITY_ICON.other!;
        const title =
          x.type === "deposit" ? t("wallet.txType.deposit") : x.type === "withdrawal" ? t("wallet.txType.withdrawal") : x.type === "transfer" ? t("wallet.txType.transfer") : x.kind && KIND_LABEL[x.kind] ? t(KIND_LABEL[x.kind]!) : t("wallet.activity.walletTx");
        return {
          key: `${x.type}-${x.id}`,
          icon: ic.icon,
          tone: ic.tone,
          title,
          sub: `${f.date(x.created_at, { day: "numeric", month: "short" })}${x.network ? ` · ${x.network}` : x.login ? ` · #${x.login}` : ""}`,
          value: x.amount !== null ? (
            <span dir="ltr" className={x.direction === "in" ? "text-up" : "text-fg"}>
              {x.direction === "in" ? "+" : "-"}
              {fmt(x.amount)}
            </span>
          ) : undefined,
          href: "/wallet/history",
        };
      })
    : activity.error
      ? []
      : null;
  const fundingRows: ListRowItem[] | null = cfg.data
    ? cfg.data.chains.map((c) => ({
        key: c.chain,
        icon: (
          <span className="relative">
            <CoinIcon coin="usdt" size={28} />
            <CoinIcon coin={c.chain === "bsc" ? "bnb" : "trx"} size={13} className="absolute -bottom-0.5 -end-1 ring-2 ring-surface" />
          </span>
        ),
        tone: "neutral" as const,
        title: `${c.token} · ${c.network}`,
        sub: t("wallet.deposit.amountHint", { min: fmt(c.min_deposit) }),
        status: c.deposits_enabled ? { label: t("dashboard.home.connected"), tone: "ember" as const } : { label: t("dashboard.home.networkUnavailable"), tone: "neutral" as const },
      }))
    : cfg.error
      ? []
      : null;
  // [the page a row stands for, the row]: rows of switched-off modules drop out
  const linkedRows: ListRowItem[] = (
    [
      [null, { key: "trader", icon: <CandlestickChart />, tone: "accent", title: "Aetheris Trader", sub: t("dashboard.trader.chip"), action: { label: t("common.open"), href: TERMINAL_URL, external: true } }],
      ["/social", { key: "copy", icon: <Copy />, tone: "pink", title: t("shell.nav.copyTrading"), sub: t("shell.nav.social"), action: { label: t("common.open"), href: "/social" } }],
      ["/partner", { key: "ib", icon: <Award />, tone: "amber", title: t("shell.nav.partner"), sub: t("dashboard.partner.chip"), action: { label: t("common.open"), href: "/partner" } }],
      [
        "/rewards/loyalty",
        {
          key: "loyalty",
          icon: <Gift />,
          tone: "lavender",
          title: t("shell.nav.loyalty"),
          sub: r ? t("dashboard.home.points", { points: r.points.balance.toLocaleString("en-US") }) : t("shell.nav.rewards"),
          ...(r ? { status: { label: r.tier.name, tone: "ember" as const } } : { action: { label: t("common.open"), href: "/rewards/loyalty" } }),
        },
      ],
    ] as [string | null, ListRowItem][]
  )
    .filter(([page]) => !page || pageOn(page))
    .map(([, row]) => row);

  return (
    <div className="pb-16">
      <DashboardBanners />
      {/* the banner above promises the cashback; this says what it takes to get it */}
      {/* a trading requirement belongs where the client already is, not only on the page they hit when
          they try to take their money out */}
      <TurnoverPanel className="mb-6" />
      <BonusSteps on="dashboard" className="mb-6" />
      <MyAccountsLayout
        header={
          <PageHeader
            className="mb-0"
            title={t("dashboard.home.myAccounts")}
            actions={
              <Link href="/accounts/new">
                <Button variant="ember" size="lg">
                  <Plus /> {t("dashboard.accounts.open")}
                </Button>
              </Link>
            }
            subtitle={
              <span className="inline-flex flex-wrap items-center gap-2">
                {t.dyn(`dashboard.greeting.${hour}`, undefined, { name: me.first_name })}
                {me.kyc_status === "verified" && (
                  <Chip size="sm" tone="up">
                    <BadgeCheck className="size-3.5" /> {t("common.verified")}
                  </Chip>
                )}
              </span>
            }
          />
        }
        main={
          <>
            {selected ? (
              <AccountHero a={toHero(selected)} accounts={heroes} onSelect={setSel} canOpen={!readOnly} />
            ) : !acc.data && !acc.error ? (
              <AccountHeroSkeleton />
            ) : (
              <AccountHeroFallback failed={!!acc.error} onRetry={acc.reload} />
            )}
            {/* a viewer session gets no money actions, and the wallet ones go when the broker switched it off */}
            {!readOnly && selected && (
              <AccountActionRow wallet={walletOn} trade={<TradeButton a={selected} className={ACTION_BUTTON_CLASS} label={t("dashboard.home.trade")} />} />
            )}
            <PromoCards items={promos} />
            <PortfolioPanel rows={positions} failed={!!detail.error} onRetry={detail.reload} />
            <WatchlistsPanel />
          </>
        }
        side={
          <>
            <AccountDetailsPanel
              figures={selected ? toFigures(selected) : null}
              loading={!acc.data && !acc.error}
              failed={!!acc.error && !accounts}
              onRetry={acc.reload}
              menu={!readOnly && selected ? <AccountActions a={selected} onChanged={acc.reload} vertical /> : undefined}
            />
            <FeedGuard title={t("dashboard.movers.title")} minHeight={320}>
              {movers}
            </FeedGuard>
          </>
        }
      />

      <div className="mt-8">
        <ReadMore open={more} onToggle={() => setMore((v) => !v)} labelMore={t("dashboard.home.readMore")} labelLess={t("dashboard.home.readLess")} />
      </div>

      {more && (
        <>
          <SectionTitle>{t("dashboard.home.accountsWalletTitle")}</SectionTitle>
          <div className="grid grid-cols-1 gap-8 md:grid-cols-2 xl:grid-cols-3">
            <Reveal>
              <AccountsPanel
                accounts={cards}
                loading={!acc.data && !acc.error}
                failed={!!acc.error}
                onRetry={acc.reload}
                extraCount={Math.max(0, ordered.length - 8)}
                actions={
                  readOnly
                    ? undefined
                    : (c) => {
                        const a = accounts?.find((x) => String(x.login) === c.login);
                        if (!a) return null;
                        return (
                          <>
                            <TradeButton a={a} size="md" className="flex-1" />
                            {a.type === "live" ? !isPropAccount(a) && <FundButton a={a} size="md" /> : <RefillButton a={a} onDone={acc.reload} size="md" />}
                            <AccountActions a={a} onChanged={acc.reload} />
                          </>
                        );
                      }
                }
              />
            </Reveal>
            <Reveal delay={0.05}>
              <BalancePanel
                total={accounts || walletTotal !== null ? totals.equity + (walletTotal ?? 0) : null}
                loading={!accounts && !acc.error}
                chip={todayPct !== null ? <span dir="ltr">{`${todayPct >= 0 ? "+" : ""}${todayPct.toFixed(2)}%`}</span> : undefined}
                chipTone={todayPct !== null && todayPct < 0 ? "down" : "up"}
                sub={walletOn ? t("dashboard.home.totalBalanceSub") : t("profile.stat.liveAccounts")}
                readOnly={readOnly}
              />
            </Reveal>
            <Reveal delay={0.1} className="flex flex-col gap-8">
              <QuickActions
                title={t("dashboard.home.quickActions")}
                items={[
                  { key: "transfer", label: t("common.transfer"), href: "/wallet/transfer", icon: <ArrowLeftRight className="rtl:-scale-x-100" />, tone: "lavender" },
                  { key: "trader", label: "Aetheris Trader", href: TERMINAL_URL, icon: <CandlestickChart />, tone: "accent", external: true },
                  { key: "copy", label: t("shell.nav.copyTrading"), href: "/social", icon: <Copy />, tone: "pink" },
                  { key: "support", label: t("shell.nav.support"), href: "/support", icon: <LifeBuoy />, tone: "amber" },
                ]}
              />
              <NotificationsPanel prompts={prompts} />
            </Reveal>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Reveal>
              <ActivityTabs
                tabs={[
                  ...(walletOn
                    ? [
                        { key: "history", label: t("dashboard.home.history"), rows: historyRows, empty: t("wallet.recent.emptyText"), more: { label: t("common.viewAll"), href: "/wallet/history" } },
                        { key: "funding", label: t("dashboard.home.funding"), rows: fundingRows, empty: t("wallet.recent.emptyText") },
                      ]
                    : []),
                  { key: "linked", label: t("dashboard.home.linked"), rows: linkedRows, empty: "" },
                ]}
              />
            </Reveal>
            <Reveal delay={0.05}>
              <StatisticCard mode={mode} onMode={setMode} range={range} onRange={setRange} points={series?.points ?? (chart.loading ? null : [])} compare={series?.compare} loading={chart.loading} />
            </Reveal>
          </div>

          <div className="mt-8">
            <ChecklistCard title={t("dashboard.steps.title")} subtitle={t("dashboard.steps.subtitle")} rows={checklist} done={done} total={list.length} />
          </div>

          <UpdatesSection />

          <SectionTitle>{t("dashboard.home.marketsTitle")}</SectionTitle>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <Reveal delay={0.05} className="xl:col-span-4">
              <FeedGuard title={t("dashboard.movers.title")} minHeight={320}>
                {movers}
              </FeedGuard>
            </Reveal>
            <Reveal delay={0.1} className="xl:col-span-8">
              <FeedGuard title={t("dashboard.heatmap.title")} minHeight={320}>
                <HeatmapCard />
              </FeedGuard>
            </Reveal>
          </div>
          {(newsOn || calendarOn) && (
            // the calendar card, the news card and the news map; a lone calendar card takes the row
            <div className={cn("mt-5 grid grid-cols-1 gap-5", newsOn && "md:grid-cols-2", newsOn && calendarOn && "xl:grid-cols-3")}>
              {calendarOn && (
                <Reveal delay={0.05}>
                  <LiveCalendarCard />
                </Reveal>
              )}
              {newsOn && (
                <>
                  <Reveal delay={0.1}>
                    <LiveNewsCard />
                  </Reveal>
                  <Reveal delay={0.15} className={cn(calendarOn && "md:col-span-2 xl:col-span-1")}>
                    <LiveWorldCard />
                  </Reveal>
                </>
              )}
            </div>
          )}

          <SectionTitle>{t("dashboard.home.moreTitle")}</SectionTitle>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
            <Reveal>
              <TraderBanner />
            </Reveal>
            <Reveal delay={0.05}>
              <AccountCard />
            </Reveal>
            <Reveal delay={0.1} className="md:col-span-2 xl:col-span-1">
              <SessionsCard />
            </Reveal>
          </div>
          {supportOn && (
            <Reveal delay={0.05} className="mt-5 block">
              <SupportCard />
            </Reveal>
          )}
        </>
      )}
    </div>
  );
}
