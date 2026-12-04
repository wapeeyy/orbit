import { NextResponse } from "next/server";
import { checkBotToken } from "@/lib/adminbot";
import { readEvents, readTraffic, type OrbitEvent } from "@/lib/events";
import { kvConfigured, kvPipeline } from "@/lib/kv";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
const DAY = 86_400_000;
const headers = { "cache-control": "no-store", "x-robots-tag": "noindex" };

const sum = (pays: { at: number; usd: number }[], since: number) => Math.round(pays.filter((p) => p.at > since).reduce((s, p) => s + p.usd, 0) * 100) / 100;
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/**
 * Read-only admin data for the owner's AI bot. Auth: ?token=… or "Authorization: Bearer …"
 * (the link is made on /admin). Nothing here can change data.
 * ?format=text → a plain-text summary; ?events=N → how many recent events (default 200, max 1000).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!kvConfigured()) return NextResponse.json({ error: "Database not connected" }, { status: 503, headers });
  if (!(await checkBotToken(token))) return NextResponse.json({ error: "Invalid or disabled link" }, { status: 401, headers });

  const n = Math.max(1, Math.min(1000, Number(url.searchParams.get("events")) || 200));
  const [ev, traffic, counts] = await Promise.all([
    readEvents(1000),
    readTraffic(30),
    kvPipeline([["SCARD", "tgsubs"], ["SCARD", "tgreminds"], ["SCARD", "pushsubs"]]) as Promise<unknown[]>,
  ]);
  const now = Date.now();
  const pays = ev.events.filter((e): e is Extract<OrbitEvent, { type: "payment" }> => e.type === "payment");
  const trials = ev.events.filter((e): e is Extract<OrbitEvent, { type: "trial" }> => e.type === "trial");

  // latest payment per wallet → approximate plan end (renewals stack, so the real end can be later)
  const latest = new Map<string, (typeof pays)[number]>();
  for (const p of pays) if (!latest.has(p.payer)) latest.set(p.payer, p); // events are newest first
  const plans = [...latest.values()].map((p) => ({ payer: p.payer, tier: p.tier, plan: p.plan, paidAt: new Date(p.at).toISOString(), endsAt: new Date(p.at + p.days * DAY).toISOString(), endsMs: p.at + p.days * DAY }));
  const active = plans.filter((p) => p.endsMs > now);
  const trialWallets = new Set(trials.map((t) => t.wallet));
  const converted = new Set(pays.filter((p) => trialWallets.has(p.payer)).map((p) => p.payer)).size;

  const summary = {
    generatedAt: new Date(now).toISOString(),
    totals: ev.totals,
    revenueUsd: { last7d: sum(pays, now - 7 * DAY), last30d: sum(pays, now - 30 * DAY) },
    payments: { last7d: pays.filter((p) => p.at > now - 7 * DAY).length, last30d: pays.filter((p) => p.at > now - 30 * DAY).length },
    trials: { today: trials.filter((t) => t.at > now - DAY).length, last7d: trials.filter((t) => t.at > now - 7 * DAY).length },
    trialToPaidPct: trialWallets.size ? Math.round((converted / trialWallets.size) * 100) : 0,
    activePlansApprox: { pro: active.filter((p) => p.tier === "pro").length, ultra: active.filter((p) => p.tier === "ultra").length },
    endingIn7Days: active.filter((p) => p.endsMs - now < 7 * DAY).map((p) => ({ payer: p.payer, tier: p.tier, plan: p.plan, paidAt: p.paidAt, endsAt: p.endsAt })),
    remindersOn: { ultraTelegram: Number(counts[0] ?? 0), telegramReminderOnly: Number(counts[1] ?? 0), phonePush: Number(counts[2] ?? 0) },
    visitors: { today: traffic.perDay[0]?.visitors ?? 0, unique7d: traffic.unique7, unique30d: traffic.unique30 },
  };

  if (url.searchParams.get("format") === "text") {
    const s = summary;
    const lines = [
      `ORBIT admin summary (${s.generatedAt})`,
      `Revenue: $${s.revenueUsd.last7d} last 7 days, $${s.revenueUsd.last30d} last 30 days, $${s.totals.revenue.toFixed(2)} all time`,
      `Payments: ${s.payments.last7d} last 7 days, ${s.payments.last30d} last 30 days, ${s.totals.payments} all time`,
      `Trials: ${s.trials.today} today, ${s.trials.last7d} last 7 days, ${s.totals.trials} all time; trial to paid ${s.trialToPaidPct}%`,
      `Active paid plans (approx.): Pro ${s.activePlansApprox.pro}, Ultra ${s.activePlansApprox.ultra}`,
      `Ending in 7 days: ${s.endingIn7Days.length ? s.endingIn7Days.map((p) => `${p.tier} ${short(p.payer)} ends ${p.endsAt.slice(0, 16)}Z`).join("; ") : "none"}`,
      `Renewal reminders on: Ultra Telegram ${s.remindersOn.ultraTelegram}, Telegram reminder-only ${s.remindersOn.telegramReminderOnly}, phone push ${s.remindersOn.phonePush}`,
      `Visitors: ${s.visitors.today} today, ${s.visitors.unique7d} unique last 7 days, ${s.visitors.unique30d} last 30 days`,
    ];
    return new NextResponse(lines.join("\n") + "\n", { headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
  }
  return NextResponse.json({ ...summary, traffic: traffic.perDay, events: ev.events.slice(0, n) }, { headers });
}
