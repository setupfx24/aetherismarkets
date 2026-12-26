import { NextResponse, type NextRequest } from "next/server";
import { IS_DEMO } from "@aetherismarkets/mock/mode";
import { ssoBindCookie } from "@aetherismarkets/ui/sso-bind";
import { TERMINAL_BASE, engine, sessionUser } from "@/lib/trading";
import { viewerHasAccount } from "@/lib/viewer";
import { publicUrl } from "@/lib/tenant-host";
import { SESSION_COOKIE } from "@/lib/gateway";

// One-click entry to Aetheris Trader. The trading room has no login of its own: every Trade button and every
// link into the terminal comes through here.
//
//   GET /trade/launch[?login=<8 digits>][&symbol=&side=&mode=&u=]
//
// Signed-out visitors are sent to /login?next=… by the proxy before this runs. For a signed-in client it picks the
// account (the one asked for, else the starred default, else the first active live one, else any active one), mints
// a one-time 60 s SSO token with the trading engine (ownership and login gate checked there) and redirects to the
// terminal, which redeems it into its own HttpOnly session. No account yet → the open-account page.
// The terminal sends visitors without a session back here, so they never see a password form.

const LOGIN_RE = /^\d{8}$/;
const PASS = ["symbol", "side", "mode", "u"] as const;

type Acc = { login?: unknown; type?: unknown; status?: unknown };

function terminalUrl(params: URLSearchParams): string {
  const q = params.toString();
  return `${TERMINAL_BASE}/${q ? `?${q}` : ""}`;
}

function redirect(to: string | URL) {
  return NextResponse.redirect(to, { status: 303, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}

export async function GET(req: NextRequest) {
  // router prefetches (a <Link> scrolled into view) must never mint a token: only a real navigation does
  const h = req.headers;
  if (h.get("next-router-prefetch") || h.get("rsc") || h.get("purpose") === "prefetch" || h.get("sec-purpose")?.includes("prefetch")) {
    return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
  }
  const sp = req.nextUrl.searchParams;
  const out = new URLSearchParams();
  for (const k of PASS) {
    const v = sp.get(k);
    if (v && v.length <= 40 && /^[\w.:-]+$/.test(v)) out.set(k, v);
  }
  const want = sp.get("login") ?? sp.get("account");

  // demo builds: the terminal opens on the sample account (no engine)
  if (IS_DEMO) {
    if (want && LOGIN_RE.test(want)) out.set("account", want);
    return redirect(terminalUrl(out));
  }

  // "Log in as client" sessions (staff, read-only `i.` or full `s.`) can look but must not get an unmarked client
  // session in the trading room, where every trade would be booked as the client's own
  const raw = req.cookies.get(SESSION_COOKIE)?.value ?? "";
  if (raw.startsWith("i.") || raw.startsWith("s.")) return redirect(publicUrl(req, "/accounts?trade=staff"));

  const user = await sessionUser(req);
  if (user === "unavailable") return redirect(publicUrl(req, "/unavailable"));
  if (!user) {
    const next = `/trade/launch${req.nextUrl.search}`;
    return redirect(publicUrl(req, `/login?next=${encodeURIComponent(next)}`));
  }

  const [list, prefs] = await Promise.all([
    engine<{ accounts?: Acc[] }>("/v1/accounts", { user, req }),
    engine<{ defaultLogin?: unknown }>("/v1/accounts/prefs", { user, req }),
  ]);
  if (list.status !== 200) return redirect(publicUrl(req, "/unavailable"));
  let accounts = (list.data.accounts ?? []).filter((a) => typeof a.login === "string" || typeof a.login === "number");
  if (user.viewer) accounts = accounts.filter((a) => viewerHasAccount(user.viewer!, String(a.login)));
  const active = accounts.filter((a) => a.status !== "archived" && a.status !== "closed");
  const byLogin = (l: unknown) => (l ? active.find((a) => String(a.login) === String(l)) : undefined);
  const pick =
    (want && LOGIN_RE.test(want) ? byLogin(want) : undefined) ??
    byLogin(prefs.status === 200 ? prefs.data.defaultLogin : null) ??
    active.find((a) => a.type === "live") ??
    active[0];
  if (!pick) return redirect(publicUrl(req, "/accounts/new?from=trade"));

  const login = String(pick.login);
  const sso = await engine<{ token?: string }>(`/v1/accounts/${login}/sso`, { user, req, body: {} });
  if (sso.status !== 200 || !sso.data.token) {
    // login gate (account disabled, KYC hold…) or the engine is down: show the account page, which explains why
    return redirect(publicUrl(req, `/accounts/${login}?trade=blocked`));
  }
  out.set("sso", sso.data.token);
  const res = redirect(terminalUrl(out));
  // the terminal redeems the token only in the browser that asked for it
  res.headers.append("set-cookie", ssoBindCookie(req, sso.data.token));
  return res;
}
