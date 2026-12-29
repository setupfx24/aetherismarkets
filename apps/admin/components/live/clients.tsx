"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight, Ban, Download, EyeOff, LogIn, MailCheck, RefreshCw, Search, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { Avatar, Button, Card, DataTable, Dialog, EmptyState, Field, Flag, PageHeader, Reveal, Segmented, buttonVariants, type Column } from "@aetherismarkets/ui";
import { useCan } from "@/components/staff-session";
import { Check } from "@/components/command/kit";
import { TextArea } from "@/components/config/kit";
import { OnlineNow, PRESENCE_POLL_MS, PresenceCell } from "@/components/clients/presence";
import { RestrictionChips } from "@/components/clients/restrictions-card";
import { ClientManageMenu, ClientStateChips, type ManageResult } from "@/components/clients/manage";
import { ClientDetailView } from "./client-detail";
import { EmailChip, ErrorState, KycChip, Mono, Pager, TableSkeleton, ago, countryName, day, downloadCsv, downloadPdf, downloadXlsx, qs, sendJson, useApi, useDebounced, useNow, when } from "./kit";
import type { Client, Stats, UsersPage } from "./types";

type Kyc = "all" | "unverified" | "pending" | "verified" | "rejected";
type Verified = "all" | "true" | "false";
type Presence = "all" | "online" | "away" | "offline";
type Sort = "new" | "online";

const PER = 25;

export function LiveClients() {
  const router = useRouter();
  const params = useSearchParams();
  const now = useNow();
  const [q, setQ] = React.useState(params.get("q") ?? "");
  const [kyc, setKyc] = React.useState<Kyc>((params.get("kyc") as Kyc) || "all");
  const [verified, setVerified] = React.useState<Verified>((params.get("verified") as Verified) || "all");
  const [page, setPage] = React.useState(1);
  const [open, setOpen] = React.useState<Client | null>(null);
  const [presence, setPresence] = React.useState<Presence>((params.get("presence") as Presence) || "all");
  const [restricted, setRestricted] = React.useState(params.get("restricted") === "true");
  const [sort, setSort] = React.useState<Sort>((params.get("sort") as Sort) || "new");
  // registration date, as whole broker days: admin.rs `parse_when`, the same rule the audit log uses
  const [from, setFrom] = React.useState(params.get("from") ?? "");
  const [to, setTo] = React.useState(params.get("to") ?? "");
  // hidden (test / spam) and deleted clients are left out unless switched on (gateway client_lifecycle.rs)
  const [showHidden, setShowHidden] = React.useState(params.get("hidden") === "include");
  const [sel, setSel] = React.useState<Set<number>>(new Set());
  const [bulk, setBulk] = React.useState<"set" | "lift" | null>(null);
  const dq = useDebounced(q.trim(), 300);
  const canBlock = useCan("clients.block");
  const canHide = useCan("clients.write");
  const canDelete = useCan("clients.delete");
  const hidden = showHidden ? "include" : null;

  React.useEffect(() => setPage(1), [dq, kyc, verified, presence, restricted, sort, showHidden, from, to]);
  React.useEffect(() => {
    router.replace(`/clients${qs({ q: dq, kyc, verified, presence, restricted: restricted ? "true" : null, sort: sort === "online" ? "online" : null, hidden, from, to })}`, { scroll: false });
  }, [dq, kyc, verified, presence, restricted, sort, hidden, from, to, router]);

  // presence changes by the minute: the page refreshes every 15 s (one query for the whole page)
  const listUrl = `/api/admin/users${qs({ q: dq, kyc, verified, presence, restricted: restricted ? "true" : null, sort: sort === "online" ? "online" : null, hidden, from, to, page, per_page: PER })}`;
  const { data, error, loading, reload } = useApi<UsersPage>(listUrl, { refreshMs: PRESENCE_POLL_MS });
  // dim the table while a new filter / page loads, not on the silent 15 s refresh
  const shownUrl = React.useRef(listUrl);
  if (!loading) shownUrl.current = listUrl;
  const switching = loading && shownUrl.current !== listUrl;
  const stats = useApi<Stats>("/api/admin/stats");
  const s = stats.data?.clients;
  const canExport = useCan("clients.export");

  /** What the export covers, printed under the title so a saved PDF still says which clients are in it. */
  function caption(n: number) {
    const parts = [
      dq ? `matching “${dq}”` : null,
      kyc !== "all" ? `KYC ${kyc}` : null,
      verified !== "all" ? (verified === "true" ? "verified emails" : "unverified emails") : null,
      presence !== "all" ? presence : null,
      restricted ? "restricted" : null,
      showHidden ? "including hidden and deleted" : null,
      from && to ? `registered ${from} to ${to}` : from ? `registered from ${from}` : to ? `registered up to ${to}` : null,
    ].filter(Boolean);
    return `${n.toLocaleString("en-US")} client${n === 1 ? "" : "s"}${parts.length ? ` · ${parts.join(" · ")}` : ""} · ${when(new Date().toISOString())}`;
  }

  async function exportAll(format: "csv" | "pdf" | "xlsx") {
    const rows: Client[] = [];
    for (let p = 1; p <= 50; p++) {
      // the same filters the table is showing, so what downloads is what is on the screen
      const filters = { q: dq, kyc, verified, presence, restricted: restricted ? "true" : null, hidden, from, to, page: p, per_page: 200, export: true };
      const r = await fetch(`/api/admin/users${qs(filters)}`, { cache: "no-store" });
      if (!r.ok) return toast.error("Export failed", { description: "Couldn't load clients. Try again." });
      const d = (await r.json()) as UsersPage;
      rows.push(...d.items);
      if (rows.length >= d.total || d.items.length === 0) break;
    }
    const name = `clients-${new Date().toISOString().slice(0, 10)}`;
    const header = ["ID", "First name", "Last name", "Email", "Phone", "Country", "Date of birth", "Email verified", "KYC", "Status", "Referral code", "Referred by ID", "Registered", "Last sign-in"];
    // a CSV is read by a machine and keeps its timestamps as they came; a PDF or a workbook is read by a person,
    // and a microsecond-precision UTC string costs three printed lines to say what one line of local time says better
    const stamp = (iso: string | null) => (format === "csv" ? iso : iso ? when(iso) : "");
    const body = rows.map((u) => [
      u.id, u.first_name, u.last_name, u.email, `${u.phone_dial} ${u.phone}`, u.country.toUpperCase(), u.date_of_birth,
      u.email_verified ? "yes" : "no", u.kyc_status, u.status, u.referral_code, u.referred_by, stamp(u.created_at), stamp(u.last_login_at),
    ]);
    if (format === "pdf") downloadPdf(name, "Clients", header, body, caption(rows.length));
    else if (format === "xlsx") downloadXlsx(name, "Clients", header, body, caption(rows.length));
    else downloadCsv(name, header, body);
  }

  const rows = data?.items ?? [];
  const allSel = rows.length > 0 && rows.every((r) => sel.has(r.id));
  const someSel = !allSel && rows.some((r) => sel.has(r.id));
  const toggle = (id: number) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const columns: Column<Client>[] = [
    ...(canBlock
      ? [
          {
            key: "sel",
            header: <Check checked={allSel} indeterminate={someSel} onChange={(v) => setSel((s) => { const n = new Set(s); rows.forEach((r) => (v ? n.add(r.id) : n.delete(r.id))); return n; })} label="Select all on this page" />,
            className: "w-[44px]",
            cell: (u: Client) => <Check checked={sel.has(u.id)} onChange={() => toggle(u.id)} label={`Select ${u.name}`} />,
          } as Column<Client>,
        ]
      : []),
    {
      key: "client",
      header: "Client",
      cell: (u) => (
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={u.name} size={34} />
          <span className="min-w-0">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{u.name}</span>
              <ClientStateChips hidden={u.hidden} deleted={u.deleted} />
              <RestrictionChips kinds={u.restrictions} max={1} />
            </span>
            <span className="block truncate text-[12px] text-fg-3">{u.email}</span>
          </span>
        </span>
      ),
    },
    {
      key: "presence",
      header: "Presence",
      className: "whitespace-nowrap",
      cell: (u) => <PresenceCell state={u.presence ?? "offline"} last={u.last_active_at} apps={u.apps} now={now} />,
    },
    { key: "id", header: "ID", cell: (u) => <Mono className="text-fg-3">{u.id}</Mono>, hideOn: "lg" },
    {
      key: "country",
      header: "Country",
      cell: (u) => (
        <span className="flex items-center gap-2" title={countryName(u.country)}>
          <Flag country={u.country} className="size-4" />
          <span className="text-fg-2">{u.country.toUpperCase()}</span>
        </span>
      ),
      hideOn: "sm",
    },
    { key: "phone", header: "Phone", className: "whitespace-nowrap", cell: (u) => <Mono className="text-fg-2">{u.phone_dial} {u.phone}</Mono>, hideOn: "xl" },
    { key: "email", header: "Email", cell: (u) => <EmailChip verified={u.email_verified} />, hideOn: "md" },
    { key: "kyc", header: "KYC", cell: (u) => <KycChip status={u.kyc_status} />, hideOn: "md" },
    { key: "ref", header: "Referral", className: "whitespace-nowrap", cell: (u) => (u.referred_by ? <Link href={`/clients/${u.referred_by}`} onClick={(e) => e.stopPropagation()} className="text-[12.5px] text-ember hover:underline">Referred · #{u.referred_by}</Link> : <span className="text-[12.5px] text-fg-3">Direct</span>), hideOn: "xl" },
    { key: "login", header: "Last sign-in", className: "whitespace-nowrap", cell: (u) => <span className="text-fg-2" title={when(u.last_login_at)}>{ago(u.last_login_at, now)}</span>, hideOn: "lg" },
    { key: "created", header: "Registered", align: "right", className: "whitespace-nowrap", cell: (u) => <span className="text-fg-2" title={when(u.created_at)}>{day(u.created_at)}</span> },
    ...(canHide || canDelete
      ? [{ key: "manage", header: <span className="sr-only">Manage</span>, align: "right", className: "w-[52px]", cell: (u: Client) => <ClientManageMenu client={u} onChanged={changed} /> } as Column<Client>]
      : []),
  ];

  // hide / unhide / delete from a row or the drawer: the list and the counts follow
  function changed(_r: ManageResult) {
    setOpen(null);
    reload();
    stats.reload();
  }

  const filtered = !!dq || kyc !== "all" || verified !== "all" || presence !== "all" || restricted || showHidden || !!from || !!to;
  const hiddenCount = (data?.counts?.hidden ?? 0) + (data?.counts?.deleted ?? 0);
  const clearFilters = () => {
    setQ("");
    setKyc("all");
    setVerified("all");
    setPresence("all");
    setRestricted(false);
    setShowHidden(false);
    setFrom("");
    setTo("");
  };
  /** The filters in force, in words, for the chip beside the export buttons. */
  const filterWords = [
    dq ? `“${dq}”` : null,
    kyc !== "all" ? `KYC ${kyc}` : null,
    verified !== "all" ? (verified === "true" ? "verified emails" : "unverified emails") : null,
    presence !== "all" ? presence : null,
    restricted ? "restricted" : null,
    showHidden ? "incl. hidden" : null,
    from && to ? `${from} → ${to}` : from ? `from ${from}` : to ? `up to ${to}` : null,
  ].filter(Boolean) as string[];

  return (
    <div className="pb-10">
      <PageHeader
        title="Clients"
        subtitle={s ? `${s.total.toLocaleString("en-US")} registered · ${s.registered_today} today · ${s.email_verified.toLocaleString("en-US")} verified emails` : "Everyone registered in the Client Area"}
        actions={
          <>
            {/* What a download will contain: the filters in force and the count, next to the buttons that
                export exactly that set. Without it a filtered PDF looked like a partial export. */}
            {filtered && data && (
              <span className="flex h-9 max-w-[420px] items-center gap-2 rounded-full border border-ember/30 bg-ember-soft px-3.5 text-[12.5px] text-fg" data-testid="filter-chip">
                <span className="truncate">
                  <span className="font-medium">{data.total.toLocaleString("en-US")} client{data.total === 1 ? "" : "s"}</span>
                  <span className="text-fg-2"> · {filterWords.join(" · ")}</span>
                </span>
                <button type="button" onClick={clearFilters} className="shrink-0 text-fg-3 hover:text-fg" aria-label="Clear filters">
                  ×
                </button>
              </span>
            )}
            <OnlineNow />
            <Button variant="surface" onClick={reload}>
              <RefreshCw /> Refresh
            </Button>
            {canExport && (
              <>
                <Button variant="surface" onClick={() => exportAll("pdf")} disabled={!data || data.total === 0} title={filtered ? "The filtered clients as a PDF" : "Every client as a PDF"}>
                  <Download /> PDF
                </Button>
                <Button variant="surface" onClick={() => exportAll("xlsx")} disabled={!data || data.total === 0} title={filtered ? "The filtered clients as an Excel workbook" : "Every client as an Excel workbook"}>
                  <Download /> Excel
                </Button>
                <Button variant="ember" onClick={() => exportAll("csv")} disabled={!data || data.total === 0} title={filtered ? "The filtered clients as a CSV" : "Every client as a CSV"}>
                  <Download /> CSV
                </Button>
              </>
            )}
          </>
        }
      />

      <Reveal>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: "Registered", value: s?.total, sub: `${s?.registered_30d ?? "—"} in the last 30 days`, icon: <Users /> },
            { label: "New · 7 days", value: s?.registered_7d, sub: `${s?.registered_today ?? "—"} today (GMT+3)`, icon: <UserPlus /> },
            { label: "Verified emails", value: s?.email_verified, sub: s && s.total ? `${Math.round((s.email_verified / s.total) * 100)}% of clients` : "—", icon: <MailCheck /> },
            { label: "KYC verified", value: s?.kyc_verified, sub: `${s?.kyc_pending ?? "—"} awaiting review`, icon: <Users /> },
          ].map((x) => (
            <div key={x.label} className="k-row flex items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-[11px] uppercase tracking-wider text-fg-3">{x.label}</div>
                <div className="k-num mt-1 text-[20px] font-medium">{x.value?.toLocaleString("en-US") ?? "—"}</div>
                <div className="truncate text-[11.5px] text-fg-3">{x.sub}</div>
              </div>
              <span className="hidden size-8 shrink-0 place-items-center rounded-full border border-line bg-surface-2 text-fg-3 sm:grid [&_svg]:size-4">{x.icon}</span>
            </div>
          ))}
        </div>
      </Reveal>

      <Reveal delay={0.05}>
        <Card className="px-4 pb-5 pt-5 sm:px-6">
          <div className="mb-4 flex flex-wrap items-center gap-2 [&>*]:shrink-0">
            <div className="flex h-9 w-full min-w-0 items-center gap-2 rounded-full border border-line bg-surface-2 px-3.5 sm:w-auto sm:min-w-[240px] sm:max-w-sm sm:flex-1 sm:shrink">
              <Search className="size-3.5 shrink-0 text-fg-3" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email, phone, referral code or ID" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-fg-3" aria-label="Search clients" />
            </div>
            <Segmented size="xs" value={verified} onChange={setVerified} options={[{ value: "all", label: "All emails" }, { value: "true", label: "Verified" }, { value: "false", label: "Unverified" }]} />
            <Segmented
              size="xs"
              value={kyc}
              onChange={setKyc}
              options={[
                { value: "all", label: "Any KYC" },
                { value: "unverified", label: "None" },
                { value: "pending", label: "Pending" },
                { value: "verified", label: "Verified" },
                { value: "rejected", label: "Rejected" },
              ]}
            />
            <Segmented
              size="xs"
              value={presence}
              onChange={setPresence}
              options={[
                { value: "all", label: "Anyone" },
                { value: "online", label: "Online" },
                { value: "away", label: "Away" },
                { value: "offline", label: "Offline" },
              ]}
            />
            <Segmented size="xs" value={sort} onChange={setSort} options={[{ value: "new", label: "Newest" }, { value: "online", label: "Last active" }]} />
            <label className="flex h-9 items-center gap-2 rounded-full border border-line bg-surface-2 px-3.5 text-[12.5px] text-fg-3">
              Registered
              <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="bg-transparent text-fg outline-none" aria-label="Registered from" />
            </label>
            <label className="flex h-9 items-center gap-2 rounded-full border border-line bg-surface-2 px-3.5 text-[12.5px] text-fg-3">
              to
              <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="bg-transparent text-fg outline-none" aria-label="Registered to" />
            </label>
            <Button size="xs" variant={restricted ? "ember" : "surface"} onClick={() => setRestricted((v) => !v)} aria-pressed={restricted} data-testid="filter-restricted">
              <Ban /> Restricted{stats.data?.clients.restricted ? ` · ${stats.data.clients.restricted}` : ""}
            </Button>
            <Button
              size="xs"
              variant={showHidden ? "ember" : "surface"}
              onClick={() => setShowHidden((v) => !v)}
              aria-pressed={showHidden}
              title="Test and spam clients staff hid, and deleted clients"
              data-testid="filter-hidden"
            >
              <EyeOff /> Show hidden{hiddenCount ? ` · ${hiddenCount}` : ""}
            </Button>
            {filtered && (
              <Button size="xs" variant="ghost" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </div>
          {canBlock && sel.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-[14px] border border-line bg-surface-2 px-3 py-2 text-[12.5px]" data-testid="bulk-bar">
              <span className="font-medium">{sel.size} selected</span>
              <Button size="xs" variant="down-outline" onClick={() => setBulk("set")}>
                <Ban /> Block sign-in
              </Button>
              <Button size="xs" variant="surface" onClick={() => setBulk("lift")}>
                <LogIn /> Unblock
              </Button>
              <button onClick={() => setSel(new Set())} className="text-fg-3 hover:text-fg">
                Clear
              </button>
            </div>
          )}
          {error ? (
            <ErrorState error={error} onRetry={reload} />
          ) : !data ? (
            <TableSkeleton />
          ) : (
            <div className={switching ? "opacity-60 transition-opacity" : "transition-opacity"}>
              <DataTable
                rows={data.items}
                pageSize={PER}
                columns={columns}
                rowKey={(u) => String(u.id)}
                onRowClick={setOpen}
                empty={
                  filtered ? (
                    <EmptyState
                      title="No clients match"
                      text={from || to ? "Try a wider date range or clear the filters." : !showHidden && hiddenCount ? "Try a different search, clear the filters or turn on “Show hidden”." : "Try a different search or clear the filters."}
                      illustration="magnifying_glass_tilted_left"
                    />
                  ) : (
                    <EmptyState
                      title="No clients yet"
                      text={hiddenCount ? `Every client is hidden or deleted (${hiddenCount}). Turn on “Show hidden” to see them.` : "Clients appear here as soon as they register in the Client Area."}
                      illustration="busts_in_silhouette"
                    />
                  )
                }
              />
              <Pager page={data.page} perPage={data.per_page} total={data.total} onPage={setPage} />
            </div>
          )}
        </Card>
      </Reveal>

      <BulkBlockDialog
        action={bulk}
        ids={[...sel]}
        onClose={() => setBulk(null)}
        onDone={() => {
          setBulk(null);
          setSel(new Set());
          reload();
          stats.reload();
        }}
      />

      <Dialog
        side="right"
        open={!!open}
        onOpenChange={(o) => !o && setOpen(null)}
        title={open ? open.name : "Client"}
        description={open ? `Client #${open.id} · registered ${day(open.created_at)}` : undefined}
        footer={
          open ? (
            <>
              <ClientManageMenu client={open} onChanged={changed} />
              <Link href={`/clients/${open.id}`} className={buttonVariants({ variant: "ember", size: "sm" })}>
                Open full profile <ArrowUpRight />
              </Link>
            </>
          ) : undefined
        }
      >
        {open && <ClientDetailView id={open.id} compact onDeleted={changed} />}
      </Dialog>
    </div>
  );
}

/** Block / unblock sign-in for the selected clients (clients.block): one reason for all, audited per client. */
function BulkBlockDialog({ action, ids, onClose, onDone }: { action: "set" | "lift" | null; ids: number[]; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setReason(""), [action]);
  if (!action) return null;
  const n = ids.length;
  async function submit() {
    if (reason.trim().length < 3) return toast.error("Give a reason", { description: "At least 3 characters." });
    setBusy(true);
    const r = await sendJson<{ done: number[]; skipped: { id: number; reason: string }[]; sessions_ended: number }>("/api/admin/client-controls/bulk", { user_ids: ids, kind: "login", action, reason: reason.trim() });
    setBusy(false);
    if (!r.ok) return toast.error(action === "set" ? "Couldn't block sign-in" : "Couldn't unblock", { description: r.error.message });
    const skipped = r.data.skipped.length;
    toast.success(action === "set" ? `Sign-in blocked for ${r.data.done.length} client${r.data.done.length === 1 ? "" : "s"}` : `Unblocked ${r.data.done.length} client${r.data.done.length === 1 ? "" : "s"}`, {
      description: `${action === "set" ? `${r.data.sessions_ended} session${r.data.sessions_ended === 1 ? "" : "s"} ended. ` : ""}${skipped ? `${skipped} skipped. ` : ""}Recorded in the audit trail.`,
    });
    onDone();
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      width={480}
      title={action === "set" ? `Block sign-in for ${n} client${n === 1 ? "" : "s"}` : `Unblock ${n} client${n === 1 ? "" : "s"}`}
      description={action === "set" ? "Every session ends at once, including view-only logins and Aetheris Trader. Sign-in shows “This account is suspended. Contact support.”" : "They can sign in again at once."}
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant={action === "set" ? "down-outline" : "ember"} onClick={submit} disabled={busy} data-testid="bulk-confirm">
            {busy ? "Saving…" : action === "set" ? "Block sign-in" : "Unblock"}
          </Button>
        </>
      }
    >
      <Field label="Reason" hint="Required · audited per client">
        <TextArea value={reason} onChange={setReason} rows={3} placeholder="e.g. Duplicate accounts, case #4412" />
      </Field>
    </Dialog>
  );
}
