// Server-only client for the reports service (services/reports, 127.0.0.1:8102). REPORTS_INTERNAL_TOKEN never
// leaves the server; the staff identity and the caller's reports.* permissions are built from the staff session
// the gateway verified (lib/bff.ts requireStaff), never from anything the browser sends.

import type { GatewayStaff } from "@/lib/gateway";
import { reportsPermsOf } from "@/lib/reports-perms";

const REPORTS_URL = (process.env.REPORTS_URL ?? "http://127.0.0.1:8102").replace(/\/$/, "");
const TOKEN = process.env.REPORTS_INTERNAL_TOKEN ?? "";

export const reportsConfigured = () => TOKEN.length > 0 || process.env.NODE_ENV !== "production";

export async function reportsFetch(path: string, init: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown; staff: GatewayStaff; timeoutMs?: number; perms?: string[] }): Promise<Response | null> {
  const headers: Record<string, string> = {
    "x-aetherismarkets-internal": TOKEN,
    "x-aetherismarkets-tenant": init.staff.tenant?.slug || "aetherismarkets",
    "x-aetherismarkets-staff-id": String(init.staff.id),
    "x-aetherismarkets-staff-name": encodeURIComponent(init.staff.name || init.staff.email),
    "x-aetherismarkets-staff-role": init.staff.role,
    "x-aetherismarkets-staff-perms": [...reportsPermsOf(init.staff), ...(init.perms ?? [])].join(","),
  };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  try {
    return await fetch(`${REPORTS_URL}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(init.timeoutMs ?? 120_000),
    });
  } catch {
    return null;
  }
}
