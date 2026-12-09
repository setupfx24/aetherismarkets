import { redirect } from "next/navigation";

// Aetheris Trader has no login page: clients enter from the Client Area's Trade button, and anyone who lands here
// (old bookmarks, expired links) is sent to its one-click launcher, which signs them straight in.
export const dynamic = "force-dynamic";

const LAUNCH_URL = `${(process.env.NEXT_PUBLIC_CLIENT_AREA_URL ?? "http://localhost:3000").replace(/\/+$/, "")}/trade/launch`;

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const login = typeof sp.login === "string" && /^\d{8}$/.test(sp.login) ? sp.login : null;
  redirect(login ? `${LAUNCH_URL}?login=${login}` : LAUNCH_URL);
}
