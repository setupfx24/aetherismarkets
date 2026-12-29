"use client";

import { Card, EmptyState, PageHeader } from "@aetherismarkets/ui";
import { IS_DEMO } from "@aetherismarkets/mock/mode";
import { LiveReportsPage } from "@/components/social-live/reports";

/** Client reports about master profiles and announcements; the demo showcase has no mock for them. */
export default function ReportsPage() {
  if (!IS_DEMO) return <LiveReportsPage />;
  return (
    <div className="pb-16">
      <PageHeader title="Content reports" subtitle="Master profiles and announcements reported by clients" />
      <Card>
        <EmptyState illustration="calendar" title="Available in live workspaces" text="Reports are read from the trading engine." />
      </Card>
    </div>
  );
}
