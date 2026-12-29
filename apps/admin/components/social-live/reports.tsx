"use client";

import * as React from "react";
import { RefreshCw } from "lucide-react";
import { Button, Card, Chip, DataTable, EmptyState, PageHeader, Segmented, type Column } from "@aetherismarkets/ui";
import { TableSkeleton, ago, useApi, useNow, when } from "@/components/live/kit";
import { ReadOnlyNote, SocialError, SocialStatus, socialWrite, useNoteAction, useSocialCan } from "./kit";

type Tab = "open" | "removed" | "dismissed";
type ReportView = {
  id: number;
  userId: number;
  masterId: number;
  master: string;
  announcementId: number | null;
  reason: string;
  details: string;
  content: string;
  status: Tab;
  note: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

const REASON: Record<string, string> = { spam: "Spam", misleading: "Misleading or false", abusive: "Abusive", other: "Other" };

export function LiveReportsPage() {
  const now = useNow();
  const canWrite = useSocialCan("social.write");
  const [tab, setTab] = React.useState<Tab>("open");
  const { data, error, reload } = useApi<{ items: ReportView[]; open: number }>(`/api/social/admin/reports?status=${tab}`, { refreshMs: 30_000 });
  const act = useNoteAction();

  const review = (r: ReportView, decision: "remove" | "dismiss") =>
    act.ask({
      title: decision === "remove" ? (r.announcementId ? "Take the announcement down" : "Clear and hide the profile") : "Dismiss the report",
      description:
        decision === "dismiss"
          ? "The content stays online. Every open report about it is closed."
          : r.announcementId
            ? `Followers of ${r.master} no longer see this announcement in the platform. Every open report about it is closed.`
            : `Clears ${r.master}'s description and hides the master from the lists; followers keep copying. To stop the master, suspend it under Masters.`,
      confirmLabel: decision === "remove" ? "Take down" : "Dismiss",
      confirmVariant: decision === "remove" ? "sell" : "ember",
      body: <p className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-[14px] border border-line bg-surface-2 p-3 text-[13px] text-fg-2">{r.content}</p>,
      run: (note) => socialWrite(`admin/reports/${r.id}/review`, { decision, note }),
      success: decision === "remove" ? "Content taken down" : "Report dismissed",
      onDone: reload,
    });

  const cols: Column<ReportView>[] = [
    { key: "m", header: "Master", sort: (r) => r.master, csv: (r) => r.master, cell: (r) => <span className="text-[13px] font-medium">{r.master}<span className="block text-[11px] font-normal text-fg-3">{r.announcementId ? "Announcement" : "Profile"}</span></span> },
    { key: "c", header: "Content", csv: (r) => r.content, cell: (r) => <span className="line-clamp-3 max-w-80 whitespace-pre-wrap text-[12px] text-fg-2" title={r.content}>{r.content}</span> },
    { key: "r", header: "Reason", csv: (r) => `${r.reason} ${r.details}`, cell: (r) => <span className="text-[12.5px]">{REASON[r.reason] ?? r.reason}{r.details && <span className="line-clamp-3 block max-w-64 text-[11.5px] text-fg-3" title={r.details}>{r.details}</span>}</span> },
    { key: "u", header: "Client", hideOn: "md", csv: (r) => r.userId, cell: (r) => <span className="font-mono text-[12px]">#{r.userId}</span> },
    { key: "t", header: "Reported", hideOn: "md", sort: (r) => Date.parse(r.createdAt), csv: (r) => r.createdAt, cell: (r) => <span className="whitespace-nowrap text-[11.5px] text-fg-3" title={when(r.createdAt)}>{ago(r.createdAt, now)}</span> },
    { key: "s", header: "Status", csv: (r) => r.status, cell: (r) => <span className="flex flex-col items-start gap-0.5"><SocialStatus status={r.status} />{r.reviewedBy && <span className="text-[10.5px] text-fg-3" title={r.note ?? undefined}>{r.reviewedBy}</span>}</span> },
    ...(tab === "open" && canWrite
      ? [
          {
            key: "x",
            header: "",
            align: "right" as const,
            cell: (r: ReportView) => (
              <span className="flex justify-end gap-1.5">
                <Button size="xs" variant="surface" onClick={() => review(r, "dismiss")}>Dismiss</Button>
                <Button size="xs" variant="sell" onClick={() => review(r, "remove")}>Take down</Button>
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="pb-16">
      <PageHeader
        title="Content reports"
        subtitle="Master profiles and announcements reported by clients. Review them promptly: app stores expect a timely answer."
        actions={
          <>
            {!canWrite && <ReadOnlyNote what="review reports" />}
            <Button variant="surface" onClick={reload}>
              <RefreshCw /> Refresh
            </Button>
          </>
        }
      />
      {error && !data ? (
        <SocialError error={error} onRetry={reload} />
      ) : (
        <Card className="p-4 sm:p-6">
          {!data ? (
            <TableSkeleton />
          ) : (
            <DataTable
              columns={cols}
              rows={data.items}
              dense
              pageSize={20}
              rowKey={(r) => String(r.id)}
              search={(r) => `${r.master} ${r.masterId} ${r.userId} ${r.content} ${r.details}`}
              searchPlaceholder="Master, client, text…"
              exportName={`content-reports-${tab}`}
              empty={<EmptyState illustration="calendar" title={tab === "open" ? "No open reports" : "Nothing here yet"} />}
              toolbar={
                <div className="flex flex-wrap items-center gap-2">
                  <Segmented
                    size="xs"
                    value={tab}
                    onChange={setTab}
                    options={[
                      { value: "open", label: "Open" },
                      { value: "removed", label: "Taken down" },
                      { value: "dismissed", label: "Dismissed" },
                    ]}
                  />
                  {data.open > 0 && <Chip size="sm" tone="warn">{data.open} open</Chip>}
                </div>
              }
            />
          )}
        </Card>
      )}
      {act.node}
    </div>
  );
}
