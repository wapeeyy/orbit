import { checkBotToken } from "@/lib/adminbot";
import { readEvents, readTraffic } from "@/lib/events";
import { kvConfigured } from "@/lib/kv";
import Admin, { type Data } from "./Dashboard";

export const dynamic = "force-dynamic";

/**
 * /admin — owner (access code in this browser), or /admin?token=… — the same page, read-only.
 * With a token the data is rendered on the server, so an AI bot that doesn't run JavaScript sees it too.
 */
export default async function AdminPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const t = (await searchParams).token;
  const token = typeof t === "string" ? t : undefined;
  if (!token) return <Admin />;
  if (!kvConfigured() || !(await checkBotToken(token))) return <Admin token={token} error="This admin link is invalid or has been turned off." />;
  let initial: Data | null = null;
  try {
    const [ev, traffic] = await Promise.all([readEvents(), readTraffic(30)]);
    initial = { ...ev, traffic } as Data;
  } catch {}
  return <Admin token={token} initial={initial} />;
}
