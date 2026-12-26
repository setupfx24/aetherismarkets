import { createHash } from "node:crypto";

/**
 * Server-only. Ties a one-time Aetheris Trader sign-in token to the browser that asked for it, so a link somebody
 * else sends ("login CSRF") can't sign a client into the sender's trading account.
 *
 * Whoever mints a token for the browser (Client Area Trade button, Back Office staff session) also sets a cookie
 * named after the token's hash on the broker's parent domain; the terminal redeems only tokens whose cookie is
 * there. One cookie per token, so several launches at once don't overwrite each other. The token itself is not in it.
 */
type Req = { headers: { get(name: string): string | null }; nextUrl: { protocol: string } };

/** A little over the token's own 60 s. */
const MAX_AGE = 90;

function cookieName(token: string) {
  return `aetheris-sso-${createHash("sha256").update(token).digest("hex").slice(0, 32)}`;
}

/** app./admin./trade.<domain> share <domain>. Localhost and bare hosts: a host-only cookie (ports share cookies). */
function parentDomain(host: string): string | undefined {
  const configured = process.env.NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN?.replace(/^\./, "").toLowerCase();
  if (configured && (host === configured || host.endsWith(`.${configured}`))) return configured;
  return /^(?:app|admin|trade)\.(.+\..+)$/.exec(host)?.[1];
}

/** The Set-Cookie value to send along with a freshly minted token. */
export function ssoBindCookie(req: Req, token: string): string {
  const first = (v: string | null) => (v ?? "").split(",")[0]!.trim().toLowerCase();
  const host = (first(req.headers.get("x-forwarded-host")) || first(req.headers.get("host"))).replace(/:\d+$/, "");
  const secure = (first(req.headers.get("x-forwarded-proto")) || req.nextUrl.protocol.replace(":", "")) === "https";
  const domain = parentDomain(host);
  return `${cookieName(token)}=1; Path=/; Max-Age=${MAX_AGE}; HttpOnly; SameSite=Lax${domain ? `; Domain=${domain}` : ""}${secure ? "; Secure" : ""}`;
}

/** Did this browser ask for `token`? */
export function ssoBound(req: { cookies: { has(name: string): boolean } }, token: string): boolean {
  return req.cookies.has(cookieName(token));
}
