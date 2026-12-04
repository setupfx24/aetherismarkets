/**
 * GET /api/engine/logout-all?next=<Client Area URL>: the Client Area's sign-out hops through here so the trading room
 * is signed out too (its session cookie is host-only, so the Client Area cannot clear it itself). Every terminal
 * session on this browser is revoked with the engine, the cookie is cleared, and the browser goes back to `next`
 * — only ever a page of the Client Area (open-redirect guard). A top-level GET on purpose: it is a navigation step;
 * the worst a cross-site link can do is end the visitor's own terminal session, and Trade signs them back in.
 */
import { NextResponse, type NextRequest } from "next/server";
import { engine, readSessions, writeSessions } from "@/lib/engine/server";

export const dynamic = "force-dynamic";

const CLIENT_AREA = (process.env.NEXT_PUBLIC_CLIENT_AREA_URL ?? "http://localhost:3000").replace(/\/+$/, "");

function safeNext(next: string | null): string {
  if (!next) return `${CLIENT_AREA}/login`;
  try {
    const u = new URL(next);
    return u.origin === new URL(CLIENT_AREA).origin ? u.toString() : `${CLIENT_AREA}/login`;
  } catch {
    return `${CLIENT_AREA}/login`;
  }
}

export async function GET(req: NextRequest) {
  const list = readSessions(req);
  await Promise.all(list.map((s) => engine("/v1/terminal/logout", { method: "POST", bearer: s.t, req })));
  const res = NextResponse.redirect(safeNext(req.nextUrl.searchParams.get("next")), 303);
  res.headers.set("cache-control", "no-store");
  res.headers.set("referrer-policy", "no-referrer");
  return writeSessions(req, res, []);
}
