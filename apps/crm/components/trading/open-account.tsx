"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowRight, Check, Copy, Info, KeyRound, Lock, RotateCw, TriangleAlert, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button, Card, CardHeader, Chip, EmptyState, Field, Icon3D, Input, KeyValue, PageHeader, Reveal, Skeleton, Stepper, Toggle, cn } from "@/components/kit";
import { Trans, useT } from "@aetherismarkets/i18n/react";
import type { MessageKey } from "@aetherismarkets/i18n";
import { PasswordInput } from "@/components/accounts/security";
import { ApiError, modeLabel, productOf, serverOf, tradingApi, useAccounts, useGroups, type AccountKind, type AccountProduct, type EngineAccount, type EngineGroup, type OpenResult } from "./api";
import { EngineGroupCard, commissionText, groupPhoto, spreadType } from "./group-card";
import { FundButton, PasswordRules, SecretField, TradeButton, livePasswordOk } from "./ui";
import { useFeatures } from "@/components/tenant-config";

// An account trades one product, CFDs or options (decided by its group's `product`, never by the group code): the
// Product step comes first while the broker offers Options accounts (tenant module `options` on and an options group
// in the catalogue); without it the wizard starts at Live / Demo and opens CFD accounts. `?product=options|cfd`
// presets the product and starts at Live / Demo; `?group=` jumps to Configure (an options group means options).
type StepKey = "product" | "account" | "type" | "configure" | "confirm" | "done";
const FLOW: StepKey[] = ["product", "account", "type", "configure", "confirm", "done"];
const STEP_LABEL: Record<StepKey, MessageKey> = {
  product: "accounts.wizard.step.product",
  account: "accounts.wizard.step.account",
  type: "accounts.wizard.step.type",
  configure: "accounts.wizard.step.configure",
  confirm: "accounts.wizard.step.confirm",
  done: "accounts.wizard.step.done",
};
const DEMO_BALANCES = [1000, 5000, 10000, 25000, 50000, 100000];

interface Cfg {
  product: AccountProduct;
  kind: AccountKind;
  group: string;
  leverage: number;
  nickname: string;
  demoBalance: number;
  ownPassword: boolean;
  password: string;
  confirm: string;
  agree: boolean;
}

// prop* groups are for prop-challenge accounts only (bought under Prop challenges), never opened here
const offers = (g: EngineGroup, kind: AccountKind, product: AccountProduct) =>
  g.enabled && !g.code.toLowerCase().startsWith("prop") && (g.accountTypes === "both" || g.accountTypes === kind) && productOf(g) === product;
const usedIn = (accounts: EngineAccount[], g: EngineGroup, kind: AccountKind) => accounts.filter((a) => a.group === g.code && a.type === kind).length;
const money = (v: number, cent: boolean) => (cent ? `USC ${(v * 100).toLocaleString("en-US")}` : `$${v.toLocaleString("en-US")}`);

/** First wizard step: CFD account or Options account (also used by the demo-build wizard). */
export function ProductCard({ product, selected, onSelect, soon }: { product: AccountProduct; selected: boolean; onSelect: () => void; soon?: boolean }) {
  const t = useT();
  const options = product === "options";
  const points = options
    ? [t("accounts.product.optionsPoint1"), t("accounts.product.optionsPoint2"), t("accounts.product.optionsPoint3")]
    : [t("accounts.product.cfdPoint1"), t("accounts.product.cfdPoint2"), t("accounts.product.cfdPoint3")];
  return (
    <button
      type="button"
      onClick={soon ? undefined : onSelect}
      disabled={soon}
      aria-pressed={soon ? undefined : selected}
      data-testid={`product-${product}`}
      className={cn(
        "relative flex h-full flex-col overflow-hidden rounded-[20px] border p-6 text-start transition-colors duration-200",
        soon ? "k-card cursor-not-allowed opacity-60" : selected ? "border-ember/60 bg-surface shadow-[0_0_0_4px_color-mix(in_oklab,var(--k-ember)_12%,transparent)]" : "k-card hover:border-[var(--k-border-top)]",
      )}
    >
      <div className="flex items-start justify-between">
        <Chip tone={options ? "info" : "neutral"} className="font-semibold tracking-wider">
          {options ? t("accounts.product.options") : t("accounts.product.cfd")}
        </Chip>
        {/* the card stays on the step rather than being removed: a lone choice with no explanation only
            prompts the question this answers */}
        {soon ? (
          <Chip tone="warn" className="font-semibold">
            {t("common.comingSoon")}
          </Chip>
        ) : (
          <span className={cn("grid size-6 place-items-center rounded-full border transition-colors", selected ? "border-ember bg-ember text-white" : "border-line")}>{selected && <Check className="size-3.5" />}</span>
        )}
      </div>
      <div className="mt-4">
        <Icon3D name={options ? "chart_increasing" : "chart_increasing_with_yen"} size={64} />
      </div>
      <div className="mt-4 text-[22px] font-semibold tracking-tight">{options ? t("accounts.product.optionsTitle") : t("accounts.product.cfdTitle")}</div>
      <p className="mt-1 text-[13.5px] text-fg-2">{options ? t("accounts.product.optionsText") : t("accounts.product.cfdText")}</p>
      <ul className="mt-4 space-y-2 text-[13px] text-fg-2">
        {points.map((f) => (
          <li key={f} className="flex items-center gap-2">
            <Check className="size-3.5 shrink-0 text-ember" /> {f}
          </li>
        ))}
      </ul>
    </button>
  );
}

function KindCard({ kind, selected, onSelect, demoGroup }: { kind: AccountKind; selected: boolean; onSelect: () => void; demoGroup?: EngineGroup }) {
  const t = useT();
  const live = kind === "live";
  const points = live
    ? [t("accounts.kind.live.point1"), t("accounts.kind.live.point2"), t("accounts.kind.live.point3")]
    : [
        t("accounts.kind.demo.virtualFunds", { amount: demoGroup ? `$${demoGroup.demoInitialBalance.toLocaleString("en-US")}` : "$10,000" }),
        t("accounts.kind.demo.refill", { count: demoGroup?.demoRefillsPerDay ?? 3 }),
        t("accounts.kind.demo.expires", { days: demoGroup?.demoExpiryDays ?? 10 }),
      ];
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "relative flex h-full flex-col overflow-hidden rounded-[20px] border p-6 text-start transition-colors duration-200",
        selected ? (live ? "border-ember/60 bg-surface shadow-[0_0_0_4px_color-mix(in_oklab,var(--k-ember)_12%,transparent)]" : "border-gold/60 bg-surface shadow-[0_0_0_4px_rgba(233,185,73,0.12)]") : "k-card hover:border-[var(--k-border-top)]",
      )}
    >
      <div className="flex items-start justify-between">
        <Chip tone={live ? "ember" : "gold"} className="font-semibold tracking-wider">
          {live ? t("accounts.badge.live") : t("accounts.badge.demo")}
        </Chip>
        <span className={cn("grid size-6 place-items-center rounded-full border transition-colors", selected ? (live ? "border-ember bg-ember text-white" : "border-gold bg-gold text-black") : "border-line")}>
          {selected && <Check className="size-3.5" />}
        </span>
      </div>
      <div className="mt-4">
        <Icon3D name={live ? "money_bag" : "rocket"} size={64} />
      </div>
      <div className="mt-4 text-[22px] font-semibold tracking-tight">{live ? t("accounts.kind.liveTitle") : t("accounts.kind.demoTitle")}</div>
      <p className="mt-1 text-[13.5px] text-fg-2">{live ? t("accounts.kind.liveText") : t("accounts.kind.demoText")}</p>
      <ul className="mt-4 space-y-2 text-[13px] text-fg-2">
        {points.map((f) => (
          <li key={f} className="flex items-center gap-2">
            <Check className={cn("size-3.5 shrink-0", live ? "text-ember" : "text-gold")} /> {f}
          </li>
        ))}
      </ul>
    </button>
  );
}

/** Steps progress under the summary. The original five-step flow keeps its wording; with the Product step the count
 *  follows the flow, and Options accounts have no leverage to change later. */
export function stepNote(t: ReturnType<typeof useT>, step: number, total: number, options: boolean) {
  if (total === 5) return t("accounts.summary.stepOf", { step: Math.min(step + 1, 5) });
  const count = t("accounts.summary.stepCount", { step: Math.min(step + 1, total), total });
  return options ? count : `${count} · ${t("accounts.summary.leverageOnly")}`;
}

function Summary({ cfg, g, step, total, showProduct }: { cfg: Cfg; g: EngineGroup; step: number; total: number; showProduct: boolean }) {
  const t = useT();
  const mode = t.dyn(`accounts.mode.${g.mode}`, modeLabel(g.mode));
  // Options account types: no leverage (option margin ignores it) and no CFD pricing model
  const options = productOf(g) === "options";
  return (
    <Card className="overflow-hidden">
      <div className="relative h-24 overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={groupPhoto(g)} alt="" className="absolute inset-0 size-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-[var(--k-surface)] to-black/20" />
        <div className="absolute bottom-3 start-5 flex items-center gap-2">
          <Chip tone={cfg.kind === "live" ? "ember" : "gold"} className="font-semibold tracking-wider">
            {cfg.kind === "live" ? t("accounts.badge.live") : t("accounts.badge.demo")}
          </Chip>
          <span className="text-[17px] font-semibold text-white">
            {g.name} · {mode}
          </span>
        </div>
      </div>
      <div className="px-6 pb-5">
        <KeyValue
          rows={[
            ...(showProduct ? [[t("accounts.label.product"), options ? t("accounts.product.optionsTitle") : t("accounts.product.cfdTitle")] as [string, string]] : []),
            [t("accounts.label.server"), <span key="s" className="font-mono">{serverOf({ type: cfg.kind })}</span>],
            [t("common.currency"), g.cent ? t("accounts.currency.uscUsCents") : "USD"],
            [t("accounts.label.positionMode"), mode],
            ...(options
              ? []
              : ([
                  [t("accounts.label.leverage"), `1:${cfg.leverage.toLocaleString("en-US")}`],
                  [t("accounts.label.pricing"), spreadType(g, t)],
                  [t("accounts.label.commission"), commissionText(g, t)],
                ] as [string, string][])),
            [t("accounts.label.marginCallStopOut"), `${g.marginCallPct}% / ${g.stopOutPct}%`],
            cfg.kind === "demo" ? [t("accounts.label.startBalance"), money(cfg.demoBalance, g.cent)] : [t("accounts.label.minFirstDeposit"), g.minDeposit > 0 ? `$${g.minDeposit.toLocaleString("en-US")}` : t("common.none")],
            [t("accounts.label.nickname"), cfg.nickname || <span key="n" className="text-fg-3">—</span>],
          ]}
        />
        <div className="mt-3 flex items-center gap-2 text-[12px] text-fg-3">
          <Lock className="size-3.5 shrink-0" /> {stepNote(t, step, total, options)}
        </div>
      </div>
    </Card>
  );
}

function Created({ res, cfg, g }: { res: OpenResult; cfg: Cfg; g: EngineGroup }) {
  const t = useT();
  // the engine reports the product with the account (its group's); an Options account opens AetherisMarkets Trader in options mode
  const a = { ...res.account, product: res.account.product ?? productOf(g) };
  const options = productOf(a) === "options";
  const c = res.credentials;
  const login = String(c.login);
  const server = serverOf(a);
  const copyAll = () => {
    const text = [`${t("accounts.label.login")}: ${login}`, `${t("accounts.label.server")}: ${server}`, c.password ? `${t("accounts.label.tradingPassword")}: ${c.password}` : null, c.investorPassword ? `${t("accounts.label.investorPassword")}: ${c.investorPassword}` : null].filter(Boolean).join("\n");
    navigator.clipboard?.writeText(text).then(
      () => toast.success(t("accounts.created.copied"), { description: t("accounts.created.copiedDesc") }),
      () => toast.error(t("accounts.created.copyFailed")),
    );
  };
  return (
    <Card className="overflow-hidden">
      <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-2 lg:items-center">
        <div>
          <span className="grid size-14 place-items-center rounded-full border border-up/30 bg-up-soft text-up">
            <Check className="size-7" />
          </span>
          <h2 className="mt-5 text-[26px] font-semibold tracking-tight">{t("accounts.created.title")}</h2>
          <p className="mt-2 text-[14px] text-fg-2">
            {a.type === "live"
              ? t("accounts.created.liveText")
              : `${t("accounts.created.demoText", { amount: `${a.cent ? "USC " : "$"}${a.balance.toLocaleString("en-US", { minimumFractionDigits: 2 })}` })}${a.demo ? ` ${t("accounts.created.demoExpires", { days: a.demo.expiryDays })}` : ""}`}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Chip tone={a.type === "live" ? "ember" : "gold"}>{a.type === "live" ? t("accounts.badge.live") : t("accounts.badge.demo")}</Chip>
            <Chip tone={options ? "info" : "neutral"}>{options ? t("accounts.product.optionsTitle") : t("accounts.product.cfdTitle")}</Chip>
            <Chip>
              {g.name} · {t.dyn(`accounts.mode.${a.mode}`, modeLabel(a.mode))}
            </Chip>
            {!options && <Chip>1:{a.leverage.toLocaleString("en-US")}</Chip>}
            {a.cent && <Chip tone="gold">USC</Chip>}
          </div>
          <div className="mt-6 flex flex-wrap gap-2">
            <TradeButton a={a} size="lg" label={t("accounts.created.openInTrader")} />
            {a.type === "live" && <FundButton a={a} size="lg" />}
            <Link href={`/accounts/${a.login}`}>
              <Button variant="surface" size="lg">
                {t("accounts.created.viewAccount")}
              </Button>
            </Link>
          </div>
        </div>
        <div className="rounded-[20px] border border-line bg-surface-2/60 p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[15px] font-medium">
              <KeyRound className="size-4 text-fg-3" /> {t("accounts.created.credentials")}
            </div>
            <Button size="xs" variant="surface" onClick={copyAll}>
              <Copy /> {t("accounts.created.copyAll")}
            </Button>
          </div>
          <div className="space-y-3">
            <SecretField label={t("accounts.label.login")} value={login} />
            <SecretField label={t("accounts.label.server")} value={server} hint="GMT+3 / GMT+2" />
            {c.password && <SecretField label={t("accounts.label.tradingPassword")} value={c.password} secret hint={t("accounts.hint.fullAccess")} />}
            {c.investorPassword && <SecretField label={t("accounts.label.investorPassword")} value={c.investorPassword} secret hint={t("accounts.hint.readOnly")} />}
          </div>
          <div className="mt-4 flex items-start gap-2 rounded-[14px] border border-warn/25 bg-warn-soft px-3.5 py-3 text-[12.5px] text-fg-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" />
            <span>
              <Trans k="accounts.created.onceWarning" tags={{ b: (ch) => <b className="text-fg">{ch}</b> }} />
            </span>
          </div>
          {cfg.ownPassword && <p className="mt-3 text-[12px] text-fg-3">{t("accounts.created.ownPasswordNote")}</p>}
        </div>
      </div>
    </Card>
  );
}

function Wizard() {
  const t = useT();
  const sp = useSearchParams();
  const groupsQ = useGroups();
  const accountsQ = useAccounts(0);
  // Cheapest first: the client reads the types as a ladder they climb, so Standard ($20) has to come before
  // Pro ($200) and VIP ($1,000). The engine returns them by code, which is alphabetical and means nothing here.
  // Name breaks a tie so the order never shuffles between loads.
  const groups = React.useMemo(
    () => [...(groupsQ.data?.groups ?? [])].sort((a, b) => a.minDeposit - b.minDeposit || a.name.localeCompare(b.name)),
    [groupsQ.data],
  );
  const accounts = accountsQ.data?.accounts ?? [];

  const features = useFeatures();
  // the broker can switch new demo accounts off (Back Office › Settings › Features); the BFF refuses them too
  const demoOn = features?.flags.demo_accounts !== false;
  // Options accounts while the broker has the Options module on (the BFF refuses them otherwise) and an options group
  const optionsOn = features?.modules.options !== false && (!groupsQ.data || groups.some((x) => x.enabled && productOf(x) === "options"));
  const flow = optionsOn ? FLOW : FLOW.slice(1);
  const wantProduct = sp.get("product");
  const [stepKey, setStepKey] = React.useState<StepKey>(wantProduct === "options" || wantProduct === "cfd" ? "account" : "product");
  const key: StepKey = flow.includes(stepKey) ? stepKey : "account";
  const step = flow.indexOf(key);
  const [dir, setDir] = React.useState(1);
  const [cfg, setCfg] = React.useState<Cfg>({
    product: wantProduct === "options" ? "options" : "cfd",
    kind: demoOn && sp.get("type") === "demo" ? "demo" : "live",
    group: sp.get("group") ?? "",
    leverage: 0,
    nickname: "",
    demoBalance: 10000,
    ownPassword: false,
    password: "",
    confirm: "",
    agree: false,
  });
  const [busy, setBusy] = React.useState(false);
  const [created, setCreated] = React.useState<OpenResult | null>(null);
  const set = <K extends keyof Cfg>(k: K, v: Cfg[K]) => setCfg((c) => ({ ...c, [k]: v }));

  const product: AccountProduct = optionsOn ? cfg.product : "cfd";
  const available = groups.filter((x) => offers(x, cfg.kind, product));
  const g = groups.find((x) => x.code === cfg.group && offers(x, cfg.kind, product)) ?? available[0];
  // Options account types have no leverage to choose: they open at the group's default
  const optionsGroup = !!g && productOf(g) === "options";

  // once groups load: honour ?group= (jump to Configure; its product wins), otherwise preselect the first group
  const [booted, setBooted] = React.useState(false);
  React.useEffect(() => {
    if (booted || !groups.length) return;
    setBooted(true);
    const want = groups.find((x) => x.code === sp.get("group"));
    const pick = want && offers(want, cfg.kind, optionsOn ? productOf(want) : "cfd") ? want : groups.find((x) => offers(x, cfg.kind, product));
    if (!pick) return;
    setCfg((c) => ({ ...c, product: productOf(pick), group: pick.code, leverage: pick.defaultLeverage, demoBalance: pick.demoInitialBalance }));
    if (want && want.code === pick.code) setStepKey("configure");
  }, [booted, groups, sp, cfg.kind, optionsOn, product]);

  const pickGroup = (x: EngineGroup) =>
    setCfg((c) => ({
      ...c,
      group: x.code,
      leverage: productOf(x) !== "options" && x.leverages.includes(c.leverage) ? c.leverage : x.defaultLeverage,
      demoBalance: c.demoBalance || x.demoInitialBalance,
    }));

  // keep the chosen group valid for the chosen account kind
  React.useEffect(() => {
    if (booted && g && g.code !== cfg.group) pickGroup(g);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booted, g?.code, cfg.group]);

  const full = g ? usedIn(accounts, g, cfg.kind) >= g.maxAccountsPerUser : false;
  const pwOk = !cfg.ownPassword || (livePasswordOk(cfg.password) && cfg.password === cfg.confirm);
  const canNext = key === "type" ? !!g && !full : key === "configure" ? !!g && (optionsGroup || g.leverages.includes(cfg.leverage)) && pwOk : key === "confirm" ? cfg.agree && pwOk : true;
  const leverage = optionsGroup && g ? g.defaultLeverage : cfg.leverage;

  const go = (d: number) => {
    setDir(d);
    setStepKey(flow[Math.max(0, Math.min(flow.length - 1, step + d))]!);
  };

  const create = async () => {
    if (!g) return;
    setBusy(true);
    try {
      const res = await tradingApi<OpenResult>("accounts", {
        body: {
          type: cfg.kind,
          group: g.code,
          leverage,
          name: cfg.nickname.trim() || undefined,
          password: cfg.ownPassword ? cfg.password : undefined,
          initialBalance: cfg.kind === "demo" ? cfg.demoBalance : undefined,
        },
      });
      setCreated(res);
      setCfg((c) => ({ ...c, password: "", confirm: "" }));
      go(1);
      toast.success(t(cfg.kind === "live" ? "accounts.wizard.openedLive" : "accounts.wizard.openedDemo", { login: res.credentials.login }), {
        description: [g.name, t.dyn(`accounts.mode.${g.mode}`, modeLabel(g.mode)), optionsGroup ? t("accounts.product.optionsTitle") : `1:${leverage}`].join(" · "),
      });
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : t("common.errorRetry");
      toast.error(t("accounts.wizard.openFailed"), { description: msg });
      if (e instanceof ApiError && (e.field === "password" || e.field === "investorPassword")) go(-1);
    } finally {
      setBusy(false);
    }
  };

  if (groupsQ.error && !groupsQ.data)
    return (
      <div className="pb-16">
        <PageHeader title={t("accounts.wizard.title")} />
        <Card>
          <EmptyState
            art="connectionLost"
            title={t("accounts.wizard.unavailableTitle")}
            text={t("accounts.wizard.unavailableText")}
            action={
              <Button variant="surface" onClick={groupsQ.reload}>
                <RotateCw /> {t("common.retry")}
              </Button>
            }
          />
        </Card>
      </div>
    );

  const demoRef = groups.find((x) => offers(x, "demo", product));
  const balances = g ? [...new Set([...DEMO_BALANCES, g.demoInitialBalance])].sort((x, y) => x - y) : DEMO_BALANCES;
  const done = key === "done";
  const productName = product === "options" ? t("accounts.product.options") : t("accounts.product.cfd");
  const review: [string, string][] = g
    ? [
        [t("common.account"), cfg.kind === "live" ? t("common.live") : t("common.demo")],
        ...(optionsOn ? [[t("accounts.label.product"), productName] as [string, string]] : []),
        [t("common.type"), g.name],
        ...(optionsGroup ? [] : [[t("accounts.label.leverage"), `1:${cfg.leverage.toLocaleString("en-US")}`] as [string, string]]),
        [t("accounts.label.startBalance"), cfg.kind === "demo" ? money(cfg.demoBalance, g.cent) : g.cent ? "USC 0.00" : "$0.00"],
      ]
    : [];

  return (
    <div className="pb-16">
      <PageHeader
        title={t("accounts.wizard.title")}
        subtitle={t("accounts.wizard.subtitle")}
        actions={
          <Link href="/accounts">
            <Button variant="surface">
              <ArrowLeft className="rtl:-scale-x-100" /> {t("accounts.list.myAccounts")}
            </Button>
          </Link>
        }
      />

      <Reveal>
        <Card className="mb-4 px-5 py-4 sm:px-6">
          <Stepper steps={flow.map((k) => t(STEP_LABEL[k]))} current={step} />
        </Card>
      </Reveal>

      {!groupsQ.data ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Skeleton className="h-[420px] rounded-[20px] xl:col-span-8" />
          <Skeleton className="hidden h-[420px] rounded-[20px] xl:col-span-4 xl:block" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div className={cn(done ? "xl:col-span-12" : "xl:col-span-8")}>
            <AnimatePresence mode="wait" custom={dir}>
              <motion.div key={key} initial={{ opacity: 0, x: dir * 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: dir * -20 }} transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}>
                {key === "product" && (
                  <Card>
                    <CardHeader title={t("accounts.wizard.productTitle")} subtitle={t("accounts.wizard.productSubtitle")} />
                    <div className="grid grid-cols-1 gap-4 px-4 pb-6 pt-4 sm:grid-cols-2 sm:px-6">
                      <ProductCard product="cfd" selected={product === "cfd"} onSelect={() => set("product", "cfd")} />
                      <ProductCard product="options" selected={false} onSelect={() => undefined} soon />
                    </div>
                  </Card>
                )}

                {key === "account" && (
                  <Card>
                    <CardHeader title={t("accounts.wizard.chooseTitle")} subtitle={t("accounts.wizard.chooseSubtitle")} />
                    <div className="grid grid-cols-1 gap-4 px-4 pb-6 pt-4 sm:grid-cols-2 sm:px-6">
                      <KindCard kind="live" selected={cfg.kind === "live"} onSelect={() => set("kind", "live")} />
                      {demoOn && <KindCard kind="demo" selected={cfg.kind === "demo"} onSelect={() => set("kind", "demo")} demoGroup={demoRef} />}
                    </div>
                  </Card>
                )}

                {key === "type" && (
                  <Card>
                    <CardHeader title={t("accounts.wizard.pickTitle")} subtitle={t(cfg.kind === "live" ? "accounts.wizard.pickSubtitleLive" : "accounts.wizard.pickSubtitleDemo", { count: available.length })} />
                    <div className="grid grid-cols-1 gap-4 px-4 pb-6 pt-4 sm:grid-cols-2 sm:px-6 2xl:grid-cols-3">
                      {available.map((x) => (
                        <EngineGroupCard key={x.code} g={x} kind={cfg.kind} used={usedIn(accounts, x, cfg.kind)} selected={g?.code === x.code} onSelect={() => pickGroup(x)} />
                      ))}
                    </div>
                  </Card>
                )}

                {key === "configure" && g && (
                  <Card>
                    <CardHeader title={t("accounts.wizard.configureTitle")} subtitle={`${g.name} · ${t.dyn(`accounts.mode.${g.mode}`, modeLabel(g.mode))} · ${cfg.kind === "live" ? t("common.live") : t("common.demo")}`} />
                    <div className="space-y-6 px-4 pb-6 pt-5 sm:px-6">
                      {optionsGroup ? (
                        <div className="flex items-start gap-3 rounded-[14px] border border-line bg-surface-2 px-4 py-3 text-[13px] text-fg-2" data-testid="options-leverage-note">
                          <Info className="mt-0.5 size-4 shrink-0 text-info" /> {t("accounts.wizard.optionsLeverage")}
                        </div>
                      ) : (
                        <div>
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-medium text-fg-2">
                            {t("accounts.label.leverage")}
                            <span className="font-normal text-fg-3">{t("accounts.wizard.leverageHint")}</span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {g.leverages.map((l) => (
                              <button
                                key={l}
                                type="button"
                                onClick={() => set("leverage", l)}
                                aria-pressed={cfg.leverage === l}
                                className={cn(
                                  "k-num h-10 min-w-20 rounded-full border px-4 text-[13.5px] font-semibold transition-colors",
                                  cfg.leverage === l ? "border-ember/60 bg-ember-soft text-ember" : "border-line bg-surface-2 text-fg-2 hover:text-fg",
                                )}
                              >
                                1:{l.toLocaleString("en-US")}
                              </button>
                            ))}
                          </div>
                          {cfg.leverage >= 1000 && (
                            <div className="mt-2 flex items-center gap-2 text-[12px] text-warn">
                              <Info className="size-3.5" /> {t("accounts.wizard.highLeverage")}
                            </div>
                          )}
                        </div>
                      )}

                      {cfg.kind === "demo" && (
                        <div>
                          <div className="mb-2 text-[12.5px] font-medium text-fg-2">{t("accounts.wizard.startingBalance")}</div>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {balances.map((b) => (
                              <button
                                key={b}
                                type="button"
                                onClick={() => set("demoBalance", b)}
                                aria-pressed={cfg.demoBalance === b}
                                className={cn("k-row flex flex-col items-start px-4 py-3 text-start transition-colors", cfg.demoBalance === b ? "border-gold/60 bg-gold-soft" : "hover:border-[var(--k-border-top)]")}
                              >
                                <span className={cn("k-num text-[17px] font-semibold", cfg.demoBalance === b ? "text-gold" : "text-fg")}>{money(b, g.cent)}</span>
                                <span className="text-[11.5px] text-fg-3">{t("accounts.wizard.virtualFunds")}</span>
                              </button>
                            ))}
                          </div>
                          <div className="mt-2 text-[12px] text-fg-3">
                            {t("accounts.wizard.refillNote", { count: g.demoRefillsPerDay, days: g.demoExpiryDays })}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Field label={t("accounts.label.nickname")} hint={t("accounts.wizard.nicknameHint")}>
                          <Input value={cfg.nickname} maxLength={32} onChange={(e) => set("nickname", e.target.value)} placeholder={t("accounts.wizard.nicknamePlaceholder")} />
                        </Field>
                        <Field label={t("accounts.label.accountCurrency")}>
                          <Input value={g.cent ? t("accounts.currency.uscLong") : t("accounts.currency.usdLong")} readOnly leading={<Wallet />} className="opacity-80" />
                        </Field>
                      </div>

                      <div className="k-row p-4">
                        <div className="flex items-center gap-4">
                          <span className="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-fg-2">
                            <KeyRound className="size-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-[14px] font-medium">{t("accounts.wizard.ownPassword")}</div>
                            <div className="text-[12.5px] text-fg-3">{t("accounts.wizard.ownPasswordHint")}</div>
                          </div>
                          <Toggle checked={cfg.ownPassword} onChange={(v) => set("ownPassword", v)} label={t("accounts.wizard.ownPasswordToggle")} />
                        </div>
                        {cfg.ownPassword && (
                          <div className="mt-4 space-y-3">
                            <Field label={t("accounts.label.tradingPassword")}>
                              <PasswordInput value={cfg.password} onChange={(v) => set("password", v)} generate />
                            </Field>
                            <PasswordRules password={cfg.password} />
                            <Field label={t("accounts.label.confirmPassword")} error={cfg.confirm && cfg.confirm !== cfg.password ? t("accounts.wizard.passwordsMismatch") : undefined}>
                              <PasswordInput value={cfg.confirm} onChange={(v) => set("confirm", v)} placeholder={t("accounts.wizard.repeatPassword")} />
                            </Field>
                          </div>
                        )}
                      </div>
                    </div>
                  </Card>
                )}

                {key === "confirm" && g && (
                  <Card>
                    <CardHeader title={t("accounts.wizard.reviewTitle")} subtitle={t("accounts.wizard.reviewSubtitle")} />
                    <div className="space-y-5 px-4 pb-6 pt-4 sm:px-6">
                      <div className={cn("grid grid-cols-2 gap-2", review.length > 4 ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-4")}>
                        {review.map(([k, v]) => (
                          <div key={k} className="k-row px-4 py-3">
                            <div className="text-[12px] text-fg-3">{k}</div>
                            <div className="k-num mt-1 truncate text-[15px] font-semibold">{v}</div>
                          </div>
                        ))}
                      </div>
                      <ul className="space-y-1.5 text-[13px] text-fg-2">
                        <li className="flex items-start gap-2">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-up" /> {cfg.ownPassword ? t("accounts.wizard.review.ownPassword") : t("accounts.wizard.review.generated")}
                        </li>
                        {cfg.kind === "live" && (
                          <li className="flex items-start gap-2">
                            <Check className="mt-0.5 size-3.5 shrink-0 text-up" /> {t("accounts.wizard.review.zeroBalance")} {g.minDeposit > 0 ? t("accounts.wizard.review.minDeposit", { amount: `$${g.minDeposit.toLocaleString("en-US")}` }) : ""}
                          </li>
                        )}
                        <li className="flex items-start gap-2">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-up" /> {t("accounts.wizard.review.fixed", { mode: t.dyn(`accounts.mode.${g.mode}`, modeLabel(g.mode)), currency: g.cent ? "USC" : "USD" })}
                        </li>
                        {optionsGroup && (
                          <li className="flex items-start gap-2">
                            <Info className="mt-0.5 size-3.5 shrink-0 text-info" /> {t("accounts.product.optionsOnly")}
                          </li>
                        )}
                      </ul>
                      <label className="flex cursor-pointer items-start gap-3 text-[13px] text-fg-2">
                        <input type="checkbox" checked={cfg.agree} onChange={(e) => set("agree", e.target.checked)} className="mt-0.5 size-4 accent-[var(--k-ember)]" />
                        <span>
                          {cfg.kind === "live"
                            ? t(optionsGroup ? "accounts.wizard.agreeLiveOptions" : "accounts.wizard.agreeLive")
                            : t("accounts.wizard.agreeDemo")}
                        </span>
                      </label>
                    </div>
                  </Card>
                )}

                {done && created && g && <Created res={created} cfg={cfg} g={g} />}
              </motion.div>
            </AnimatePresence>

            {!done && (
              <div className="mt-4 flex items-center justify-between gap-3">
                <Button variant="ghost" onClick={() => go(-1)} disabled={step === 0 || busy}>
                  <ArrowLeft className="rtl:-scale-x-100" /> {t("common.back")}
                </Button>
                {key !== "confirm" ? (
                  <Button variant="ember" size="lg" onClick={() => go(1)} disabled={!canNext}>
                    {t("common.continue")} <ArrowRight className="rtl:-scale-x-100" />
                  </Button>
                ) : (
                  <Button variant="ember" size="lg" disabled={!canNext || busy} onClick={create}>
                    {busy ? t("accounts.wizard.opening") : cfg.kind === "live" ? t("accounts.wizard.openLive") : t("accounts.wizard.openDemo")} {!busy && <Check />}
                  </Button>
                )}
              </div>
            )}
          </div>

          {!done && g && (
            <div className="hidden xl:col-span-4 xl:block">
              <div className="sticky top-24">
                <Summary cfg={cfg} g={g} step={step} total={flow.length} showProduct={optionsOn} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function LiveOpenAccount() {
  return (
    <React.Suspense fallback={null}>
      <Wizard />
    </React.Suspense>
  );
}
