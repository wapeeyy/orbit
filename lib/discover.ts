import type { DexPair } from "./dex";
import { getHolders } from "./holders";
import { narratives, type VolumeZone } from "./analysis";
import { cachedVerify, verifyPending, type Verify } from "./verify";
import { DEFAULTS, reasons } from "./filters";
import { kvConfigured, kvGet, kvPipeline } from "./kv";

// Senarai coin Solana yang DexScreener tengah tonjolkan
const SOURCES: { path: string; tag: string }[] = [
  { path: "token-profiles/latest/v1", tag: "New profile" },
  { path: "token-boosts/latest/v1", tag: "New boost" },
  { path: "token-boosts/top/v1", tag: "Top boost" },
  { path: "community-takeovers/latest/v1", tag: "CTO" },
];

// Penapis awal (longgar) sebelum semak holder — jimat kredit Helius
const PRE_MIN_LIQ = 5_000;
const PRE_MIN_MC = 10_000;
const MAX_HOLDER_CHECKS = 30;
const CONCURRENCY = 2; // plan percuma Helius cepat kena 429 (rpc() backs off on 429)
const HOLDER_TTL_MS = 10 * 60_000;
// holder results: Redis (shared by every instance, key hold:<ca>, 10 min); memory only when there is no Redis
const holderCache = new Map<string, { at: number; v: NonNullable<Candidate["holders"]> }>();
// the full Discover list, built by the scheduled tick (/api/cron) and read by /api/discover
const DATA_KEY = "discover:data";
const DATA_TTL_SEC = 90;
const FRESH_MS = 50_000; // the tick rebuilds when the stored list is older than this

export type Candidate = {
  ca: string;
  name: string;
  symbol: string;
  image?: string;
  url: string;
  dexId: string;
  tags: string[];
  priceUsd: number | null;
  marketCap: number | null;
  liquidityUsd: number;
  volume24h: number;
  change24h: number | null;
  ageHours: number | null;
  buys24h: number;
  sells24h: number;
  holders: {
    top10Pct: number;
    top1Pct: number;
    wallets: number;
    mintRevoked: boolean;
    freezeRevoked: boolean;
  } | null;
  holdersError?: string;
  description: string | null;
  narratives: string[];
  links: { type: string; url: string }[];
  pairAddress: string;
  zone?: VolumeZone | null; // diisi oleh browser melalui /api/zone
  verify?: Verify | null; // ORBIT Verified (real-trader check), from cache; checked in the background
};

export type DiscoverResult = { updatedAt: number; scanned: number; candidates: Candidate[] };

type ListItem = { chainId: string; tokenAddress: string; description?: string };
type PairWithTxns = DexPair & {
  info?: { imageUrl?: string; websites?: { url: string }[]; socials?: { type: string; url: string }[] };
  pairCreatedAt?: number;
  txns?: { h24?: { buys: number; sells: number } };
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`DexScreener ${res.status}`);
  return res.json() as Promise<T>;
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    }),
  );
  return out;
}

let cache: { at: number; data: DiscoverResult } | null = null;
const CACHE_MS = 60_000;

async function stored(): Promise<DiscoverResult | null> {
  if (!kvConfigured()) return null;
  const raw = await kvGet(DATA_KEY).catch(() => null);
  return raw ? (JSON.parse(raw) as DiscoverResult) : null;
}

/** For /api/discover: the list the tick stored in Redis; if there is none, build it once with a short budget */
export async function discover(): Promise<DiscoverResult> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  const hit = await stored();
  if (hit) {
    cache = { at: Date.now(), data: hit };
    return hit;
  }
  return build(15_000, false);
}

/**
 * Scheduled tick (/api/cron): rebuild the list when it is older than ~50 s, then ORBIT-verify the coins that pass
 * every other default filter (this used to run after every /api/discover request).
 */
export async function refreshDiscover(budgetMs = 30_000) {
  if (!kvConfigured()) return { skipped: "no redis" };
  const cur = await stored();
  if (cur && Date.now() - cur.updatedAt < FRESH_MS) return { skipped: "fresh" };
  const [lock] = (await kvPipeline([["SET", "discover:lock", "1", "NX", "EX", 55]])) as [string | null];
  if (lock !== "OK") return { skipped: "locked" };
  try {
    const start = Date.now();
    const data = await build(Math.round(budgetMs * 0.7), true);
    const basic = { ...DEFAULTS, needVerified: false };
    const todo = data.candidates.filter((c) => !c.verify && reasons(c, basic).length === 0).map((c) => ({ ca: c.ca, pool: c.pairAddress, dexId: c.dexId }));
    const left = budgetMs - (Date.now() - start);
    const verified = todo.length && left > 3000 ? await verifyPending(todo, 4, left).catch(() => 0) : 0;
    return { built: data.candidates.length, verified, ms: Date.now() - start };
  } finally {
    await kvPipeline([["DEL", "discover:lock"]]).catch(() => null);
  }
}

async function build(budgetMs: number, save: boolean): Promise<DiscoverResult> {
  // 1. Kumpul CA Solana dari semua senarai
  const tags = new Map<string, Set<string>>();
  const descs = new Map<string, string>();
  const lists = await Promise.allSettled(
    SOURCES.map((s) => getJson<ListItem[]>(`https://api.dexscreener.com/${s.path}`)),
  );
  lists.forEach((r, i) => {
    if (r.status !== "fulfilled" || !Array.isArray(r.value)) return;
    for (const x of r.value) {
      if (x.chainId !== "solana" || !x.tokenAddress) continue;
      if (!tags.has(x.tokenAddress)) tags.set(x.tokenAddress, new Set());
      tags.get(x.tokenAddress)!.add(SOURCES[i].tag);
      if (x.description && !descs.has(x.tokenAddress)) descs.set(x.tokenAddress, x.description);
    }
  });
  const cas = [...tags.keys()];

  // 2. Data pasaran, 30 token setiap panggilan
  const chunks: string[][] = [];
  for (let i = 0; i < cas.length; i += 30) chunks.push(cas.slice(i, i + 30));
  const pairLists = await Promise.all(
    chunks.map((c) => getJson<PairWithTxns[]>(`https://api.dexscreener.com/tokens/v1/solana/${c.join(",")}`).catch(() => [])),
  );
  const best = new Map<string, PairWithTxns>();
  for (const p of pairLists.flat()) {
    const ca = p.baseToken?.address;
    if (!ca || !tags.has(ca)) continue;
    const cur = best.get(ca);
    if (!cur || (p.liquidity?.usd ?? 0) > (cur.liquidity?.usd ?? 0)) best.set(ca, p);
  }

  const now = Date.now();
  let candidates: Candidate[] = [...best.entries()].map(([ca, p]) => ({
    ca,
    name: p.baseToken.name,
    symbol: p.baseToken.symbol,
    image: p.info?.imageUrl,
    url: p.url,
    dexId: p.dexId,
    tags: [...tags.get(ca)!],
    priceUsd: p.priceUsd ? Number(p.priceUsd) : null,
    marketCap: p.marketCap ?? p.fdv ?? null,
    liquidityUsd: p.liquidity?.usd ?? 0,
    volume24h: p.volume?.h24 ?? 0,
    change24h: p.priceChange?.h24 ?? null,
    ageHours: p.pairCreatedAt ? (now - p.pairCreatedAt) / 3_600_000 : null,
    buys24h: p.txns?.h24?.buys ?? 0,
    sells24h: p.txns?.h24?.sells ?? 0,
    holders: null,
    description: descs.get(ca) ?? null,
    narratives: narratives(p.baseToken.name, p.baseToken.symbol, descs.get(ca)),
    links: [
      ...(p.info?.websites ?? []).slice(0, 1).map((w) => ({ type: "website", url: w.url })),
      ...(p.info?.socials ?? []).filter((x) => x.type === "twitter" || x.type === "telegram"),
    ],
    pairAddress: p.pairAddress,
  }));

  // 3. Semak holder untuk yang lepas penapis awal (ikut volume tertinggi)
  const toCheck = candidates
    .filter((c) => c.liquidityUsd >= PRE_MIN_LIQ && (c.marketCap ?? 0) >= PRE_MIN_MC)
    .sort((a, b) => b.volume24h - a.volume24h)
    .slice(0, MAX_HOLDER_CHECKS);

  const started = Date.now();
  const kv = kvConfigured();
  const shared = kv && toCheck.length ? ((await kvPipeline(toCheck.map((c) => ["GET", `hold:${c.ca}`])).catch(() => [])) as (string | null)[]) : [];
  const fresh: (string | number)[][] = [];
  const holderJob = pool(toCheck, CONCURRENCY, async (c) => {
    const i = toCheck.indexOf(c);
    if (shared[i]) {
      c.holders = JSON.parse(shared[i]!);
      return;
    }
    const hit = holderCache.get(c.ca);
    if (hit && Date.now() - hit.at < HOLDER_TTL_MS) {
      c.holders = hit.v;
      return;
    }
    if (Date.now() - started > budgetMs) {
      c.holdersError = "Not checked yet — refresh";
      return;
    }
    try {
      const pairAddr = best.get(c.ca)!.pairAddress;
      const h = await getHolders(c.ca, { [pairAddr]: c.dexId });
      c.holders = {
        top10Pct: h.top10Pct,
        top1Pct: h.top1Pct,
        wallets: h.holders.length,
        mintRevoked: h.mintAuthority === null,
        freezeRevoked: h.freezeAuthority === null,
      };
      if (kv) fresh.push(["SET", `hold:${c.ca}`, JSON.stringify(c.holders), "EX", HOLDER_TTL_MS / 1000]);
      else holderCache.set(c.ca, { at: Date.now(), v: c.holders });
    } catch (e) {
      c.holdersError = (e as Error).message;
    }
  });
  await holderJob;
  if (fresh.length) await kvPipeline(fresh).catch(() => null);

  candidates = candidates.sort((a, b) => b.volume24h - a.volume24h);
  const ver = await cachedVerify(candidates.map((c) => c.ca)).catch(() => ({}) as Record<string, Verify>);
  for (const c of candidates) c.verify = ver[c.ca] ?? null;
  const data = { updatedAt: now, scanned: cas.length, candidates };
  cache = { at: now, data };
  if (kv && (save || !(await stored()))) await kvPipeline([["SET", DATA_KEY, JSON.stringify(data), "EX", DATA_TTL_SEC]]).catch(() => null);
  return data;
}
