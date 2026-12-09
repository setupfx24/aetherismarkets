"use client";

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Infinity as InfinityIcon,
  Network,
  Users,
} from "lucide-react";
import {
  Avatar,
  Button,
  Card,
  CardHeader,
  Chip,
  Donut,
  Flag,
  Money,
  PageHeader,
  Progress,
  Reveal,
  cn,
  formatMoney,
} from "@/components/kit";
import {
  fmtLots,
  fmtPct,
  usePartner,
  type NetworkNode,
  type NetworkResp,
  type Programme,
} from "./api";
import { useT } from "@aetherismarkets/i18n/react";
import { CardEmpty, PageFallback, SkeletonGrid, TierChip } from "./ui";

const TIER_COLORS = ["var(--k-ember)", "var(--k-gold)", "#22c55e", "#38bdf8", "#a1a1aa"];

type Tree = {
  kids: Map<number, NetworkNode[]>;
  byId: Map<number, NetworkNode>;
};

function buildTree(nodes: NetworkNode[], rootId: number): Tree {
  const kids = new Map<number, NetworkNode[]>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    const p = n.parentId ?? rootId;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p)!.push(n);
  }
  return { kids, byId };
}

function subtree(t: Tree, id: number): NetworkNode[] {
  return (t.kids.get(id) ?? []).flatMap((k) => [k, ...subtree(t, k.id)]);
}

const sortKids = (t: Tree, list: NetworkNode[]) =>
  [...list].sort(
    (a, b) =>
      Number(t.kids.has(b.id)) - Number(t.kids.has(a.id)) ||
      b.lotsMonth - a.lotsMonth ||
      a.name.localeCompare(b.name),
  );

type OpenMap = Record<string, boolean>;
const Ctx = React.createContext<{
  open: OpenMap;
  toggle: (id: string) => void;
  tree: Tree;
}>({ open: {}, toggle: () => {}, tree: { kids: new Map(), byId: new Map() } });

function Branch({
  children,
  last,
}: {
  children: React.ReactNode;
  last: boolean;
}) {
  return (
    <li className="relative ps-4 sm:ps-9">
      <span
        aria-hidden
        className={cn(
          "absolute start-0 top-0 w-px bg-fg-3/30",
          last ? "h-[30px]" : "h-full",
        )}
      />
      <span
        aria-hidden
        className="absolute start-0 top-[30px] h-px w-4 bg-fg-3/40 sm:w-9"
      />
      <div className="pb-2.5">{children}</div>
    </li>
  );
}

function Collapsible({
  open,
  children,
}: {
  open: boolean;
  children: React.ReactNode;
}) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          className="overflow-hidden"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function NodeStats({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <div className="hidden items-center gap-5 md:flex">
      {items.map(([k, v]) => (
        <div key={k} className="text-end">
          <div className="text-[11.5px] text-fg-3">
            {k}
          </div>
          <div className="k-num text-[13px] font-medium">{v}</div>
        </div>
      ))}
    </div>
  );
}

const initials = (name: string) =>
  name.replace(/[^\p{L}\s]/gu, "").trim() || "?";

/** Why a client's lots earned nothing this month. The reason describes the partner's own commission rather than
 *  the client's details, so it shows whatever clientVisibility is set to. */
function MissedLine({ c }: { c: NetworkNode }) {
  const t = useT();
  if (!(c.missedLotsMonth > 0)) return <>{t("partner.network.noTradesThisMonth")}</>;
  const reason = c.missedReason ? t.dyn(`partner.reason.${c.missedReason}`, c.missedReason.replace(/_/g, " ")) : t("partner.reason.notEligible");
  return <>{t("partner.network.missedThisMonth", { lots: fmtLots(c.missedLotsMonth, 1), reason })}</>;
}

function PartnerNode({ c }: { c: NetworkNode }) {
  const t = useT();
  const { open, toggle, tree } = React.useContext(Ctx);
  const kids = sortKids(tree, tree.kids.get(c.id) ?? []);
  const isOpen = !!open[c.id];
  const net = subtree(tree, c.id);
  const lots = c.lotsMonth + net.reduce((s, k) => s + k.lotsMonth, 0);
  const earned = c.earnedMonth + net.reduce((s, k) => s + k.earnedMonth, 0);
  const hasKids = kids.length > 0;
  return (
    <div>
      <div
        role={hasKids ? "button" : undefined}
        tabIndex={hasKids ? 0 : undefined}
        onClick={hasKids ? () => toggle(String(c.id)) : undefined}
        onKeyDown={
          hasKids
            ? (e) =>
                (e.key === "Enter" || e.key === " ") &&
                (e.preventDefault(), toggle(String(c.id)))
            : undefined
        }
        className={cn(
          "flex items-center gap-3 rounded-[14px] border px-3.5 py-2.5 transition-colors",
          hasKids
            ? "cursor-pointer border-gold/25 bg-gold/[0.05] hover:border-gold/40"
            : "border-line bg-surface-2",
        )}
      >
        <span className="relative shrink-0">
          <Avatar name={initials(c.name)} size={hasKids ? 38 : 32} />
          {c.country && (
            <Flag
              country={c.country.toLowerCase()}
              className="absolute -bottom-0.5 -end-1 size-3.5 ring-2 ring-surface-2"
            />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[13.5px] font-medium">{c.name}</span>
            <TierChip tier={c.tier} />
            {hasKids && (
              <Chip size="sm" tone="gold">
                {t("partner.network.subIb")}
              </Chip>
            )}
          </div>
          <div className="mt-0.5 truncate text-[11.5px] text-fg-3">
            {hasKids
              ? t("partner.network.inTheirNetwork", {
                  n: net.length,
                  lots: fmtLots(lots, 1),
                })
              : c.lotsMonth
                ? t("partner.network.lotsThisMonth", {
                    lots: fmtLots(c.lotsMonth),
                  })
                : <MissedLine c={c} />}
          </div>
        </div>
        <NodeStats
          items={[
            [t("partner.lotsMonth"), fmtLots(lots)],
            [
              t("partner.network.toYouMonth"),
              <span key="c" className={earned ? "text-up" : "text-fg-3"}>
                {formatMoney(earned)}
              </span>,
            ],
          ]}
        />
        {hasKids && (
          <span className="grid size-7 shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-fg-2">
            <ChevronDown
              className={cn(
                "size-3.5 transition-transform",
                isOpen && "rotate-180",
              )}
            />
          </span>
        )}
      </div>
      {hasKids && (
        <Collapsible open={isOpen}>
          <ul className="ms-3 mt-2.5 sm:ms-5">
            {kids.map((k, i) => (
              <Branch key={k.id} last={i === kids.length - 1}>
                <PartnerNode c={k} />
              </Branch>
            ))}
          </ul>
        </Collapsible>
      )}
    </div>
  );
}

function DirectGroupNode({ list }: { list: NetworkNode[] }) {
  const t = useT();
  const { open, toggle } = React.useContext(Ctx);
  const [all, setAll] = React.useState(false);
  const isOpen = !!open.direct;
  const lots = list.reduce((s, c) => s + c.lotsMonth, 0);
  const earned = list.reduce((s, c) => s + c.earnedMonth, 0);
  const active = list.filter((c) => c.lotsMonth > 0).length;
  const shown = all ? list : list.slice(0, 12);
  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => toggle("direct")}
        onKeyDown={(e) =>
          (e.key === "Enter" || e.key === " ") &&
          (e.preventDefault(), toggle("direct"))
        }
        className="flex cursor-pointer items-center gap-3 rounded-[14px] border border-ember/25 bg-ember/[0.05] px-3.5 py-2.5 hover:border-ember/40"
      >
        <span className="grid size-[34px] shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-fg-2">
          <Users className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-medium">
            <span className="shrink-0">{t("partner.network.directClients", { count: list.length })}</span>
            {/* who they are, so the collapsed group is not just a count (names follow clientVisibility) */}
            {list.length > 0 && (
              <span className="min-w-0 truncate text-[12.5px] font-normal text-fg-3">
                ({list.map((c) => c.name).join(", ")})
              </span>
            )}
            <TierChip tier={1} />
          </div>
          <div className="truncate text-[11.5px] text-fg-3">
            {t("partner.network.directGroupHint", { n: active })}
          </div>
        </div>
        <NodeStats
          items={[
            [t("partner.lotsMonth"), fmtLots(lots)],
            [
              t("partner.network.toYouMonth"),
              <span key="c" className={earned ? "text-up" : "text-fg-3"}>
                {formatMoney(earned)}
              </span>,
            ],
          ]}
        />
        <span className="grid size-7 shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-fg-2">
          <ChevronDown
            className={cn(
              "size-3.5 transition-transform",
              isOpen && "rotate-180",
            )}
          />
        </span>
      </div>
      <Collapsible open={isOpen}>
        <div className="ms-3 border-s border-fg-3/30 pb-1 ps-4 pt-2.5 sm:ms-5 sm:ps-9">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-3">
            {shown.map((c) => (
              <Link
                key={c.id}
                href="/partner/clients"
                className="k-row flex items-center gap-2.5 px-3 py-2 transition-colors hover:bg-surface-3/60"
              >
                <Avatar name={initials(c.name)} size={26} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 truncate text-[12.5px] font-medium">
                    <span className="truncate">{c.name}</span>
                    {c.country && (
                      <Flag
                        country={c.country.toLowerCase()}
                        className="size-3"
                      />
                    )}
                  </div>
                  <div className="text-[11px] text-fg-3">
                    {c.lotsMonth > 0
                      ? t("partner.tradedThisMonth")
                      : <MissedLine c={c} />}
                  </div>
                </div>
                <span
                  className={cn(
                    "k-num text-[12px]",
                    c.lotsMonth ? "text-fg" : "text-fg-3",
                  )}
                >
                  {c.lotsMonth
                    ? t("partner.lotsN", { lots: fmtLots(c.lotsMonth, 1) })
                    : "—"}
                </span>
              </Link>
            ))}
          </div>
          {list.length > 12 && (
            <Button
              size="xs"
              variant="ghost"
              className="mt-2"
              onClick={() => setAll((v) => !v)}
            >
              {all
                ? t("partner.network.showFewer")
                : t("partner.network.showAll", { n: list.length })}
            </Button>
          )}
        </div>
      </Collapsible>
    </div>
  );
}


function TierCard({
  tier,
  pct,
  nodes,
  total,
  delay,
}: {
  tier: number;
  pct: number | null;
  nodes: NetworkNode[];
  total: number;
  delay: number;
}) {
  const t = useT();
  const list = nodes.filter((c) => c.tier === tier);
  const lots = list.reduce((s, c) => s + c.lotsMonth, 0);
  const share = total > 0 ? (lots / total) * 100 : 0;
  const earned = list.reduce((s, c) => s + c.earnedMonth, 0);
  const [title, note] =
    tier >= 1 && tier <= 3
      ? [
          t.dyn(`partner.network.tier${tier}Title`),
          t.dyn(`partner.network.tier${tier}Note`),
        ]
      : [
          t("partner.tierN", { n: tier }),
          t("partner.levelsBelow", { n: tier - 1 }),
        ];
  return (
    <Reveal delay={delay} className="min-w-0">
      <Card className="h-full px-5 py-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <TierChip tier={tier} />
              <span className="text-[13.5px] font-medium">{title}</span>
            </div>
            <div className="mt-1 text-[12px] text-fg-3">{note}</div>
          </div>
          {pct !== null && (
            <Chip tone={tier === 1 ? "ember" : tier === 2 ? "gold" : "neutral"}>
              {t("partner.ofRate", { pct: fmtPct(pct) })}
            </Chip>
          )}
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          <div>
            <div className="text-[12px] text-fg-3">
              {t("partner.network.people")}
            </div>
            <div className="k-num mt-0.5 text-[20px] font-semibold">
              {list.length}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-fg-3">
              {t("partner.lots")}
            </div>
            <div className="k-num mt-0.5 text-[20px] font-semibold">
              {fmtLots(lots, 1)}
            </div>
            <div className="k-num text-[11px] text-fg-3">
              {total > 0
                ? t("partner.network.pctOfNetwork", { pct: share.toFixed(1) })
                : t("partner.network.thisMonth")}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[12px] text-fg-3">
              {t("partner.network.toYou")}
            </div>
            <Money
              value={earned}
              countUp={false}
              decimals={2}
              className={cn(
                "mt-0.5 block truncate text-[20px] font-semibold",
                earned ? "text-up" : "text-fg",
              )}
            />
            <div className="text-[11px] text-fg-3">
              {t("partner.network.thisMonth")}
            </div>
          </div>
        </div>
        <Progress
          value={share}
          tone={tier === 1 ? "ember" : tier === 2 ? "gold" : "up"}
          className="mt-4"
        />
      </Card>
    </Reveal>
  );
}

/* ------------------------------------------------------------------ */

export function LivePartnerNetwork() {
  const t = useT();
  const TITLE = t("partner.network.title");
  const SUBTITLE = t("partner.network.subtitle");
  const { data, error, reload } = usePartner<NetworkResp>("network");
  const { data: prog } = usePartner<Programme>("programme");
  const tree = React.useMemo(
    () => (data ? buildTree(data.nodes, data.root.id) : null),
    [data],
  );
  const [open, setOpen] = React.useState<OpenMap>({ direct: true });
  const toggle = React.useCallback(
    (id: string) => setOpen((o) => ({ ...o, [id]: !o[id] })),
    [],
  );

  if (!data || !tree)
    return (
      <PageFallback
        title={TITLE}
        subtitle={SUBTITLE}
        error={error}
        onRetry={reload}
        skeleton={
          <SkeletonGrid
            rows={[
              { cols: "md:grid-cols-3", h: "h-[170px]", n: 3 },
              { cols: "xl:grid-cols-[2fr_1fr]", h: "h-[420px]", n: 2 },
            ]}
          />
        }
      />
    );

  const rootKids = sortKids(tree, tree.kids.get(data.root.id) ?? []);
  const directIbs = rootKids.filter((c) => tree.kids.has(c.id));
  const directClients = rootKids.filter((c) => !tree.kids.has(c.id));
  const allIbs = data.nodes.filter((c) => tree.kids.has(c.id));
  const total = data.nodes.reduce((s, c) => s + c.lotsMonth, 0);
  // what the whole tree paid the partner this month: the one number the page never actually showed them
  const earnedTotal = data.nodes.reduce((s, c) => s + c.earnedMonth, 0);
  const tierList = Array.from({ length: data.tiers }, (_, i) => i + 1);
  const tierPct = (t: number) =>
    prog?.tiers.find((x) => x.tier === t)?.pct ?? null;
  const tierLots = tierList.map((t) =>
    data.nodes.filter((c) => c.tier === t).reduce((s, c) => s + c.lotsMonth, 0),
  );
  const levelName =
    prog?.levels.find((l) => l.key === data.root.level)?.name ??
    data.root.level;
  const ibRank = allIbs
    .map((c) => {
      const net = subtree(tree, c.id);
      return {
        c,
        n: net.length,
        lots: c.lotsMonth + net.reduce((s, k) => s + k.lotsMonth, 0),
      };
    })
    .sort((a, b) => b.lots - a.lots || b.n - a.n)
    .slice(0, 8);

  const expandAll = () => {
    const m: OpenMap = { direct: true };
    allIbs.forEach((c) => (m[c.id] = true));
    setOpen(m);
  };

  return (
    <div className="pb-24">
      <PageHeader
        title={TITLE}
        subtitle={SUBTITLE}
        actions={
          data.nodes.length > 0 ? (
            <>
              <Button variant="surface" onClick={() => setOpen({})}>
                <ChevronsDownUp /> {t("partner.network.collapseAll")}
              </Button>
              <Button variant="surface" onClick={expandAll}>
                <ChevronsUpDown /> {t("partner.network.expandAll")}
              </Button>
            </>
          ) : undefined
        }
      />

      <div
        className={cn(
          "grid grid-cols-1 gap-4",
          tierList.length >= 3 ? "md:grid-cols-3" : "md:grid-cols-2",
        )}
      >
        {tierList.map((t, i) => (
          <TierCard
            key={t}
            tier={t}
            pct={tierPct(t)}
            nodes={data.nodes}
            total={total}
            delay={i * 0.05}
          />
        ))}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Reveal delay={0.1} className="min-w-0 xl:col-span-8">
          <Card className="h-full">
            <CardHeader
              title={t("partner.network.tree")}
              subtitle={
                allIbs.length
                  ? t("partner.network.treeHintIbs")
                  : t("partner.network.treeHint")
              }
              icon={<Network />}
              action={
                <Chip tone="ember" dot>
                  {t("partner.network.peopleCount", {
                    count: data.nodes.length,
                  })}{" "}
                  · {t("partner.network.tiersCount", { n: data.tiers })}
                </Chip>
              }
            />
            <div className="px-3 pb-6 pt-5 sm:px-6">
              <Ctx.Provider value={{ open, toggle, tree }}>
                <div className="k-hot-card relative flex items-center gap-4 overflow-hidden rounded-[16px] px-4 py-3.5">
                  <Avatar name={initials(data.root.name)} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[15px] font-medium">
                        {t("partner.network.you", { name: data.root.name })}
                      </span>
                      <Chip size="sm" tone="gold">
                        {levelName}
                      </Chip>
                    </div>
                    <div className="mt-0.5 text-[12px] text-fg-2">
                      {t("partner.subIbCount", { count: directIbs.length })} ·{" "}
                      {t("partner.network.directClients", {
                        count: directClients.length,
                      })}{" "}
                      ·{" "}
                      {t("partner.network.networkLotsMonth", {
                        lots: fmtLots(total, 1),
                      })}
                    </div>
                  </div>
                  {/* the partner's own earnings, on the row that is about them; the code sits under it */}
                  <div className="shrink-0 text-end">
                    <div className="text-[11.5px] text-fg-3">
                      {t("partner.network.toYouMonth")}
                    </div>
                    <div className={cn("k-num text-[17px] font-semibold leading-tight", earnedTotal ? "text-up" : "text-fg-3")}>
                      {formatMoney(earnedTotal)}
                    </div>
                    <div className="mt-0.5 hidden font-mono text-[11px] text-fg-3 sm:block">
                      {data.root.code}
                    </div>
                  </div>
                </div>
                {data.nodes.length === 0 ? (
                  <CardEmpty
                    className="mt-4"
                    title={t("partner.network.emptyTitle")}
                    text={t("partner.network.emptyText")}
                  >
                    <Link href="/partner/links">
                      <Button size="sm" variant="surface">
                        {t("partner.network.getLinks")}
                      </Button>
                    </Link>
                  </CardEmpty>
                ) : (
                  <ul className="ms-3 mt-2.5 sm:ms-6">
                    {directIbs.map((c, i) => (
                      <Branch
                        key={c.id}
                        last={
                          directClients.length === 0 &&
                          i === directIbs.length - 1
                        }
                      >
                        <PartnerNode c={c} />
                      </Branch>
                    ))}
                    {directClients.length > 0 && (
                      <Branch last>
                        <DirectGroupNode list={directClients} />
                      </Branch>
                    )}
                  </ul>
                )}
              </Ctx.Provider>
            </div>
          </Card>
        </Reveal>

        <div className="flex min-w-0 flex-col gap-4 xl:col-span-4">
          <Reveal delay={0.12}>
            <Card>
              <CardHeader
                title={t("partner.network.lotsByTier")}
                subtitle={t("partner.network.lotsByTierSubtitle", {
                  lots: fmtLots(total, 1),
                })}
              />
              <div className="px-5 pb-6 pt-4 sm:px-6">
                {total > 0 ? (
                  <div className="flex flex-col items-center gap-5 sm:flex-row xl:flex-col 2xl:flex-row">
                    <Donut
                      size={160}
                      thickness={18}
                      data={tierList.map((t, i) => ({
                        label: `L${t}`,
                        value: tierLots[i]!,
                        color: TIER_COLORS[i % TIER_COLORS.length],
                      }))}
                      center={
                        <div>
                          <div className="k-num text-[20px] font-semibold">
                            {total.toFixed(total >= 100 ? 0 : 1)}
                          </div>
                          <div className="text-[11px] text-fg-3">
                            {t("partner.network.lotsUnit")}
                          </div>
                        </div>
                      }
                    />
                    <TierLegend
                      tiers={tierList}
                      lots={tierLots}
                      total={total}
                      pct={tierPct}
                    />
                  </div>
                ) : (
                  <>
                    <TierLegend
                      tiers={tierList}
                      lots={tierLots}
                      total={total}
                      pct={tierPct}
                    />
                    <p className="mt-3 text-[12px] text-fg-3">
                      {t("partner.network.noLots")}
                    </p>
                  </>
                )}
              </div>
            </Card>
          </Reveal>
          {ibRank.length > 0 && (
            <Reveal delay={0.16}>
              <Card>
                <CardHeader
                  title={t("partner.network.leaderboard")}
                  subtitle={t("partner.network.leaderboardSubtitle")}
                  icon={<Users />}
                />
                <div className="space-y-2 px-4 pb-5 pt-4 sm:px-6">
                  {ibRank.map(({ c, lots, n }, i) => (
                    <button
                      key={c.id}
                      onClick={() => {
                        // open the path from the root down to this partner
                        const m: OpenMap = { [c.id]: true };
                        let p = c.parentId;
                        while (p && tree.byId.has(p)) {
                          m[p] = true;
                          p = tree.byId.get(p)!.parentId;
                        }
                        setOpen((o) => ({ ...o, ...m }));
                      }}
                      className="k-row flex w-full items-center gap-3 px-3.5 py-2.5 text-start transition-colors hover:bg-surface-3/60"
                    >
                      <span className="w-4 font-mono text-[11px] text-fg-3">
                        {i + 1}
                      </span>
                      <Avatar name={initials(c.name)} size={30} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 truncate text-[13px] font-medium">
                          <span className="truncate">{c.name}</span>{" "}
                          <TierChip tier={c.tier} />
                        </div>
                        <div className="text-[11px] text-fg-3">
                          {t("partner.network.peopleCount", { count: n })}
                        </div>
                      </div>
                      <span className="k-num text-[13px] font-medium">
                        {fmtLots(lots, 1)}
                      </span>
                    </button>
                  ))}
                </div>
              </Card>
            </Reveal>
          )}
          <Reveal delay={0.2}>
            <Card className="flex items-start gap-4 px-5 py-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-surface-2 text-fg-2">
                <InfinityIcon className="size-5" />
              </span>
              <div>
                <div className="text-[14px] font-medium">
                  {t("partner.network.permanentTitle")}
                </div>
                <p className="mt-1 text-[12.5px] leading-relaxed text-fg-3">
                  {t("partner.network.permanentText")}
                </p>
              </div>
            </Card>
          </Reveal>
        </div>
      </div>
    </div>
  );
}

function TierLegend({
  tiers,
  lots,
  total,
  pct,
}: {
  tiers: number[];
  lots: number[];
  total: number;
  pct: (t: number) => number | null;
}) {
  const tt = useT();
  return (
    <div className="w-full flex-1 space-y-2">
      {tiers.map((t, i) => (
        <div key={t} className="k-row flex items-center gap-3 px-3.5 py-2">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{ background: TIER_COLORS[i % TIER_COLORS.length] }}
          />
          <span className="flex-1 text-[12.5px]">
            {tt("partner.tierN", { n: t })}
            {pct(t) !== null && (
              <span className="text-fg-3">
                {" "}
                · {tt("partner.ofRate", { pct: fmtPct(pct(t)!) })}
              </span>
            )}
          </span>
          <span className="k-num text-[12.5px] font-medium">
            {fmtLots(lots[i]!, 1)}
          </span>
          <span className="k-num w-12 text-end text-[11.5px] text-fg-3">
            {total > 0 ? `${((lots[i]! / total) * 100).toFixed(1)}%` : "—"}
          </span>
        </div>
      ))}
    </div>
  );
}
