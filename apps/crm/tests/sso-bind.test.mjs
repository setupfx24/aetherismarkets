import test from "node:test";
import assert from "node:assert/strict";
import { ssoBindCookie, ssoBound } from "../../../packages/ui/src/lib/sso-bind.ts";

const req = (headers, protocol = "http:") => ({ headers: new Headers(headers), nextUrl: { protocol } });
const jar = (...set) => {
  const names = new Set(set.map((c) => c.split("=")[0]));
  return { cookies: { has: (n) => names.has(n) } };
};
const A = "tokenAAAAAAAAAAAAAAAA";
const B = "tokenBBBBBBBBBBBBBBBB";

test("a token is accepted only in the browser it was minted for", () => {
  const h = req({ host: "app.example.com", "x-forwarded-proto": "https" });
  const a = ssoBindCookie(h, A);
  const b = ssoBindCookie(h, B);
  assert.equal(ssoBound(jar(a), A), true);
  assert.equal(ssoBound(jar(a), B), false);
  assert.equal(ssoBound(jar(), A), false);
  // two launches at once
  assert.equal(ssoBound(jar(a, b), A) && ssoBound(jar(a, b), B), true);
  assert.ok(!a.includes(A), "the token itself is never in the cookie");
});

test("the cookie reaches the terminal's sibling host, and is Secure and HttpOnly", () => {
  for (const host of ["app.example.com", "admin.example.com"]) {
    const c = ssoBindCookie(req({ host, "x-forwarded-proto": "https" }), A);
    assert.match(c, /; HttpOnly; SameSite=Lax; Domain=example\.com; Secure$/);
  }
  const local = ssoBindCookie(req({ host: "localhost:3000" }), A);
  assert.doesNotMatch(local, /Domain|Secure/);
});
