// Server-only client for the IB / referral service (services/ib, 127.0.0.1:8096).
// IB_INTERNAL_TOKEN never leaves the server. The staff identity headers are built here from the staff session
// the gateway verified (lib/bff.ts requireStaff), never from anything the browser sends.

import type { GatewayStaff } from "@/lib/gateway";

const IB_URL = (process.env.IB_URL ?? "http://127.0.0.1:8096").replace(/\/+$/, "");
const IB_TOKEN = process.env.IB_INTERNAL_TOKEN ?? "";

export const ibConfigured = () => IB_TOKEN.length > 0 || process.env.NODE_ENV !== "production";

type Method = "GET" | "POST" | "PUT" | "PATCH";

export async function ib<T = unknown>(path: string, init: { method?: Method; body?: unknown; staff: GatewayStaff; timeoutMs?: number }): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    "x-aetherismarkets-internal": IB_TOKEN,
    "x-aetherismarkets-tenant": init.staff.tenant?.slug || "aetherismarkets",
    "x-aetherismarkets-staff-id": String(init.staff.id),
    "x-aetherismarkets-staff-name": encodeURIComponent(init.staff.name || init.staff.email),
    "x-aetherismarkets-staff-role": init.staff.role,
  };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  try {
    const res = await fetch(`${IB_URL}${path}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { error: { code: "bad_gateway", message: "The partner service returned an unexpected response." } };
    }
    return { status: res.status, data: data as T };
  } catch {
    return { status: 503, data: { error: { code: "unavailable", message: "The partner service is unavailable. Please try again shortly." } } as T };
  }
}
