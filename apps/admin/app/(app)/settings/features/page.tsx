"use client";

import { IS_DEMO } from "@aetherismarkets/mock/mode";
import { ComingSoon } from "@aetherismarkets/ui";
import { LiveFeatures } from "@/components/rbac/settings";

export default function Page() {
  return IS_DEMO ? <ComingSoon title="Features & modules" text="Per-tenant modules and feature flags are shown on live builds." /> : <LiveFeatures />;
}
