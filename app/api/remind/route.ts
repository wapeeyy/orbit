import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { keyFrom } from "@/lib/auth";
import { kvConfigured, kvGet, kvPipeline } from "@/lib/kv";
import { pushId, vapidKeys } from "@/lib/push";
import type { PushRec, TgRemind } from "@/lib/remind";
import { subId, tgName, tgReady } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
const nocache = { "cache-control": "no-store" };

/** A paid code (trials have their own end-of-trial offer; lifetime codes never end) */
function paid(req: Request) {
  const key = keyFrom(req);
  if (!key || key.trial || key.exp > Date.UTC(2090, 0, 1)) return null;
  return { key, raw: req.headers.get("x-orbit-key")!.trim(), id: subId(req.headers.get("x-orbit-key")!), tier: key.tier ?? "pro" };
}

/** Renewal reminders status: Telegram reminder link (any paid plan) and Web Push key */
export async function GET(req: Request) {
  const p = paid(req);
  if (!p) return NextResponse.json({ error: "Paid plans only" }, { status: 402 });
  if (!kvConfigured()) return NextResponse.json({ ready: false }, { headers: nocache });
  const [rem, push, sub] = (await kvPipeline([["GET", `tgremind:${p.id}`], ["GET", `push:${p.id}`], ["GET", `tgsub:${p.id}`]])) as (string | null)[];
  // keep the stored expiry in step with the code (e.g. after a manual code change)
  const fix: (string | number)[][] = [];
  if (rem) fix.push(["SET", `tgremind:${p.id}`, JSON.stringify({ ...(JSON.parse(rem) as TgRemind), exp: p.key.exp, tier: p.tier })]);
  if (push) fix.push(["SET", `push:${p.id}`, JSON.stringify({ ...(JSON.parse(push) as PushRec), exp: p.key.exp, tier: p.tier })]);
  if (fix.length) await kvPipeline(fix);
  let link: string | null = null;
  if (tgReady()) {
    const code = randomBytes(9).toString("base64url");
    await kvPipeline([["SET", `tglink:${code}`, JSON.stringify({ id: p.id, exp: p.key.exp, tier: p.tier, remind: true }), "EX", 1800]]);
    link = `https://t.me/${tgName()}?start=${code}`;
  }
  return NextResponse.json(
    {
      ready: true,
      telegram: { ready: tgReady(), connected: !!rem || !!(sub && JSON.parse(sub).chat), viaAlerts: !rem && !!sub, link },
      push: { publicKey: vapidKeys()?.publicKey ?? null, devices: push ? (JSON.parse(push) as PushRec).subs.length : 0 },
    },
    { headers: nocache },
  );
}

type Sub = { endpoint?: string; keys?: { p256dh?: string; auth?: string } };

/** Turn on renewal notifications on this phone / browser: { subscription } */
export async function POST(req: Request) {
  const p = paid(req);
  if (!p) return NextResponse.json({ error: "Paid plans only" }, { status: 402 });
  if (!kvConfigured()) return NextResponse.json({ error: "Database not connected" }, { status: 503 });
  const b = (await req.json().catch(() => null)) as { subscription?: Sub } | null;
  const s = b?.subscription;
  if (!s?.endpoint || !/^https:\/\//.test(s.endpoint) || s.endpoint.length > 1000 || !s.keys?.p256dh || !s.keys?.auth)
    return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
  const raw = await kvGet(`push:${p.id}`);
  const rec: PushRec = raw ? JSON.parse(raw) : { exp: p.key.exp, tier: p.tier, subs: [] };
  const id = pushId(s.endpoint);
  rec.exp = p.key.exp;
  rec.tier = p.tier;
  rec.subs = [...rec.subs.filter((x) => x.id !== id), { id, endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }].slice(-5);
  await kvPipeline([["SET", `push:${p.id}`, JSON.stringify(rec)], ["SADD", "pushsubs", p.id]]);
  return NextResponse.json({ ok: true, devices: rec.subs.length }, { headers: nocache });
}

/** Turn off: { endpoint } removes one device, { telegram: true } removes the Telegram reminder link */
export async function DELETE(req: Request) {
  const p = paid(req);
  if (!p) return NextResponse.json({ error: "Paid plans only" }, { status: 402 });
  if (!kvConfigured()) return NextResponse.json({ error: "Database not connected" }, { status: 503 });
  const b = (await req.json().catch(() => ({}))) as { endpoint?: string; telegram?: boolean };
  if (b.telegram) {
    const rem = await kvGet(`tgremind:${p.id}`);
    if (rem) await kvPipeline([["DEL", `tgremind:${p.id}`], ["SREM", "tgreminds", p.id], ["DEL", `tgrchat:${(JSON.parse(rem) as TgRemind).chat}`]]);
  }
  if (b.endpoint) {
    const raw = await kvGet(`push:${p.id}`);
    if (raw) {
      const rec = JSON.parse(raw) as PushRec;
      rec.subs = rec.subs.filter((x) => x.id !== pushId(b.endpoint!));
      await kvPipeline(rec.subs.length ? [["SET", `push:${p.id}`, JSON.stringify(rec)]] : [["DEL", `push:${p.id}`], ["SREM", "pushsubs", p.id]]);
    }
  }
  return NextResponse.json({ ok: true }, { headers: nocache });
}
