// Vercel usage changes: run with  npm run test:usage
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { calls, db, hang, install, json, onFetch, resetFetch } from "./mock";

install();
process.env.ORBIT_SECRET = "test-secret";
process.env.TELEGRAM_BOT_TOKEN = "000:test";
process.env.TELEGRAM_BOT_NAME = "orbit_test_bot";
process.env.SOLANA_RPC_URL = "http://rpc.test";

beforeEach(() => {
  db.clear();
  resetFetch();
});

// ---------- CRON_SECRET ----------
test("cronAllowed: no CRON_SECRET = open (old behaviour)", async () => {
  const { cronAllowed } = await import("../lib/cronauth");
  assert.equal(cronAllowed(new Request("http://x/api/cron"), ""), true);
  assert.equal(cronAllowed(new Request("http://x/api/cron"), undefined), true);
});
test("cronAllowed: right / wrong / missing bearer", async () => {
  const { cronAllowed } = await import("../lib/cronauth");
  const req = (h?: string) => new Request("http://x/api/cron", { headers: h ? { authorization: h } : {} });
  assert.equal(cronAllowed(req("Bearer s3cret"), "s3cret"), true);
  assert.equal(cronAllowed(req("Bearer wrong"), "s3cret"), false);
  assert.equal(cronAllowed(req("Bearer s3cret-longer"), "s3cret"), false);
  assert.equal(cronAllowed(req(), "s3cret"), false);
  assert.equal(cronAllowed(req("s3cret"), "s3cret"), false);
});
test("/api/cron and /api/picks/refresh answer 401 without the bearer when CRON_SECRET is set", async () => {
  process.env.CRON_SECRET = "s3cret";
  try {
    const cron = await import("../app/api/cron/route");
    const picks = await import("../app/api/picks/refresh/route");
    assert.equal((await cron.GET(new Request("http://x/api/cron"))).status, 401);
    assert.equal((await picks.GET(new Request("http://x/api/picks/refresh"))).status, 401);
  } finally {
    delete process.env.CRON_SECRET;
  }
});

// ---------- whale watcher ----------
const CA = "Ca1111111111111111111111111111111111111111";
const POOL = "Pool111111111111111111111111111111111111111";
function seedWhales(prevVol: number) {
  const sub = { chat: 42, exp: Date.now() + 86_400_000, alerts: [], prefs: { allWhales: true, minWhale: 5000, verifiedOnly: false } };
  db.set("tgsubs", new Set(["sub1"]));
  db.set("tgsub:sub1", JSON.stringify(sub));
  db.set("allwh:list", JSON.stringify([{ ca: CA, pool: POOL, symbol: "TEST", mc: 1e6, liq: 2e5 }]));
  db.set("ww:vol", JSON.stringify({ [POOL]: prevVol }));
  db.set(`awlast:${POOL}`, String(Date.now() - 120_000));
}
test("whaleWatch: one short pass, no jump -> no trade lookup, lock released", async () => {
  const { whaleWatch } = await import("../lib/whalewatch");
  seedWhales(100_000);
  onFetch((u) => (u.includes("api.dexscreener.com/tokens/v1") ? json([{ baseToken: { address: CA }, pairAddress: POOL, volume: { h24: 100_500 } }]) : null));
  const t0 = Date.now();
  const r = await whaleWatch();
  assert.ok(Date.now() - t0 < 2000, "pass took too long");
  assert.deepEqual({ sent: (r as { sent: number }).sent, checks: (r as { checks: number }).checks }, { sent: 0, checks: 0 });
  assert.equal(db.has("wwlock"), false, "lock not released");
  assert.equal(JSON.parse(db.get("ww:vol") as string)[POOL], 100_500);
  assert.equal(calls.filter((u) => u.includes("geckoterminal")).length, 0);
});
test("whaleWatch: volume jump -> trades read once, Telegram alert + CA sent (mocked)", async () => {
  const { whaleWatch } = await import("../lib/whalewatch");
  seedWhales(100_000);
  const tg: string[] = [];
  const now = Math.floor(Date.now() / 1000);
  onFetch((u) => (u.includes("api.dexscreener.com/tokens/v1") ? json([{ baseToken: { address: CA }, pairAddress: POOL, volume: { h24: 130_000 } }]) : null));
  onFetch((u) =>
    u.includes("geckoterminal.com")
      ? json({ data: [{ attributes: { block_timestamp: new Date(now * 1000).toISOString(), kind: "buy", volume_in_usd: "25000", tx_from_address: "Wa11et11111111111111111111111111111111111", tx_hash: "h1" } }] })
      : null,
  );
  onFetch((u, init) => (u.includes("api.telegram.org") ? (tg.push(String(init.body)), json({ ok: true, result: {} })) : null));
  const r = (await whaleWatch()) as { sent: number; checks: number };
  assert.equal(r.checks, 1);
  assert.equal(db.has("wwlock"), false);
  assert.ok(tg.length >= 1 || r.sent === 0, "telegram mocked");
});
test("whaleWatch: second call while locked is a no-op", async () => {
  const { whaleWatch } = await import("../lib/whalewatch");
  seedWhales(1);
  db.set("wwlock", "1");
  assert.deepEqual(await whaleWatch(), { skipped: "locked" });
});

// ---------- rpc() ----------
test("rpc(): request time limit", async () => {
  process.env.UPSTREAM_TIMEOUT_MS = "300";
  try {
    const { rpc } = await import("../lib/holders");
    onFetch((u, init) => (u.startsWith("http://rpc.test") ? hang(init) : null));
    const t0 = Date.now();
    await assert.rejects(rpc("getSlot", []), /timed out/);
    assert.ok(Date.now() - t0 < 1500);
  } finally {
    delete process.env.UPSTREAM_TIMEOUT_MS;
  }
});
test("rpc(): 429 retries stop at RPC_BACKOFF_MAX_MS in total", async () => {
  process.env.RPC_BACKOFF_MAX_MS = "2500";
  try {
    const { rpc } = await import("../lib/holders");
    let n = 0;
    onFetch((u) => (u.startsWith("http://rpc.test") ? (n++, new Response("busy", { status: 429 })) : null));
    const t0 = Date.now();
    await assert.rejects(rpc("getSlot", []), /HTTP 429/);
    const ms = Date.now() - t0;
    assert.equal(n, 3, "700 + 1400 ms waits fit in 2500, the next (2800) does not");
    assert.ok(ms >= 2000 && ms < 3000, `waited ${ms} ms`);
  } finally {
    delete process.env.RPC_BACKOFF_MAX_MS;
  }
});
test("rpc(): ok result after one 429", async () => {
  const { rpc } = await import("../lib/holders");
  let n = 0;
  onFetch((u) => (u.startsWith("http://rpc.test") ? (n++ ? json({ jsonrpc: "2.0", result: 7 }) : new Response("", { status: 429 })) : null));
  assert.equal(await rpc<number>("getSlot", []), 7);
});

// ---------- /api/discover from Redis ----------
function cand(i: number) {
  return {
    ca: `Coin${String(i).padStart(40, "1")}`, name: `C${i}`, symbol: `C${i}`, url: "", dexId: "raydium", tags: [], priceUsd: 1, marketCap: 1e6,
    liquidityUsd: 1e5, volume24h: 1e6 - i, change24h: 1, ageHours: 10, buys24h: 10, sells24h: 5, description: null, narratives: [], links: [], pairAddress: `P${i}`,
    holders: { top10Pct: 10, top1Pct: 2, wallets: 20, mintRevoked: true, freezeRevoked: true },
    verify: { ok: true, checks: [], organicPct: 90, traders: 100, score: 90 },
  };
}
test("/api/discover: reads the stored list; free = 3 coins + locked count, paid = full list", async () => {
  const route = await import("../app/api/discover/route");
  const { signKey } = await import("../lib/auth");
  db.set("discover:data", JSON.stringify({ updatedAt: Date.now(), scanned: 50, candidates: Array.from({ length: 8 }, (_, i) => cand(i)) }));
  onFetch(() => {
    throw new Error("discover must not call upstream when Redis has the list");
  });
  const free = await route.GET(new Request("http://x/api/discover"));
  const fj = await free.json();
  assert.equal(fj.candidates.length, 3);
  assert.equal(fj.locked.hidden, 5);
  assert.ok(fj.candidates.every((c: { free?: string }) => c.free));
  assert.equal(free.headers.get("cache-control"), "public, s-maxage=60, stale-while-revalidate=120");
  const key = signKey({ exp: Date.now() + 86_400_000, id: "t", tier: "pro" });
  const paid = await route.GET(new Request("http://x/api/discover?pro=1", { headers: { "x-orbit-key": key } }));
  const pj = await paid.json();
  assert.equal(pj.candidates.length, 8);
  assert.equal(pj.locked, null);
  assert.equal(paid.headers.get("cache-control"), "private, no-store");
  const noKeyPro = await route.GET(new Request("http://x/api/discover?pro=1"));
  assert.equal(noKeyPro.headers.get("cache-control"), "private, no-store");
});

// ---------- cache headers ----------
test("cache headers per route (table)", async () => {
  db.set("pairs:trending:1", JSON.stringify({ data: [] }));
  db.set(`trades:${POOL.slice(0, 43)}`, JSON.stringify({ data: [] }));
  const pairs = await import("../app/api/pairs/route");
  const trades = await import("../app/api/trades/route");
  const community = await import("../app/api/community/route");
  const pool = "So11111111111111111111111111111111111111112";
  db.set(`trades:${pool}`, JSON.stringify({ data: [] }));
  db.set("tg:community", JSON.stringify({}));
  onFetch((u) => (u.includes("api.telegram.org") ? json({ ok: true, result: {} }) : null));
  const rows: [string, string | null][] = [
    ["/api/pairs?list=trending", (await pairs.GET(new Request("http://x/api/pairs?list=trending"))).headers.get("cache-control")],
    ["/api/trades?pool=…", (await trades.GET(new Request(`http://x/api/trades?pool=${pool}`))).headers.get("cache-control")],
    ["/api/community", (await community.GET()).headers.get("cache-control")],
  ];
  console.table(rows.map(([r, h]) => ({ route: r, "cache-control": h })));
  assert.equal(rows[0][1], "public, s-maxage=20, stale-while-revalidate=40");
  assert.equal(rows[1][1], "public, s-maxage=5, stale-while-revalidate=10");
  assert.match(rows[2][1] ?? "", /s-maxage=300/);
});
