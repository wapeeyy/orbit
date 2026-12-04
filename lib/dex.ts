import { isTimeout, upstream } from "./net";
export type DexPair = {
  dexId: string;
  url: string;
  pairAddress: string;
  baseToken: { address: string; name: string; symbol: string };
  quoteToken: { address: string; name: string; symbol: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  fdv?: number;
  marketCap?: number;
  volume?: { h24?: number; h6?: number; h1?: number; m5?: number };
  priceChange?: { h24?: number; h6?: number; h1?: number; m5?: number };
  txns?: Record<"m5" | "h1" | "h6" | "h24", { buys: number; sells: number }>;
  priceNative?: string;
  pairCreatedAt?: number;
  info?: { imageUrl?: string };
};

export type Window = "m5" | "h1" | "h6" | "h24";

export type Market = {
  name: string;
  symbol: string;
  image?: string;
  priceUsd: number | null;
  marketCap: number | null;
  fdv: number | null;
  liquidityUsd: number;
  mainPairLiquidityUsd: number | null;
  volume24h: number | null;
  change24h: number | null;
  dexId: string | null;
  url: string | null;
  pairAddress: string | null;
  pairCount: number;
  pairAddresses: Record<string, string>; // pairAddress -> dexId
  priceSol: number | null; // harga dalam SOL (untuk demo trade)
  createdAt: number | null;
  txns: DexPair["txns"] | null;
  changes: DexPair["priceChange"] | null;
  volumes: DexPair["volume"] | null;
};

export async function getMarket(mint: string): Promise<Market | null> {
  const res = await fetch(`https://api.dexscreener.com/token-pairs/v1/solana/${mint}`, {
    next: { revalidate: 30 },
    signal: upstream(),
  }).catch((e) => {
    throw isTimeout(e) ? new Error("DexScreener timed out") : e;
  });
  if (!res.ok) throw new Error(`DexScreener ${res.status}`);
  const pairs = ((await res.json()) as DexPair[]) ?? [];
  if (!Array.isArray(pairs) || pairs.length === 0) return null;

  const sorted = [...pairs].sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
  const main = sorted[0];
  const self = main.baseToken.address === mint ? main.baseToken : main.quoteToken;
  const pairAddresses: Record<string, string> = {};
  for (const p of pairs) pairAddresses[p.pairAddress] = p.dexId;

  return {
    name: self.name,
    symbol: self.symbol,
    image: main.info?.imageUrl,
    priceUsd: main.baseToken.address === mint && main.priceUsd ? Number(main.priceUsd) : null,
    marketCap: main.marketCap ?? null,
    fdv: main.fdv ?? null,
    liquidityUsd: pairs.reduce((s, p) => s + (p.liquidity?.usd ?? 0), 0),
    mainPairLiquidityUsd: main.liquidity?.usd ?? null,
    volume24h: pairs.reduce((s, p) => s + (p.volume?.h24 ?? 0), 0),
    change24h: main.priceChange?.h24 ?? null,
    dexId: main.dexId,
    url: main.url,
    pairAddress: main.pairAddress,
    priceSol:
      main.baseToken.address === mint && main.quoteToken.address === "So11111111111111111111111111111111111111112" && main.priceNative
        ? Number(main.priceNative)
        : null,
    createdAt: main.pairCreatedAt ?? null,
    txns: main.txns ?? null,
    changes: main.priceChange ?? null,
    volumes: main.volume ?? null,
    pairCount: pairs.length,
    pairAddresses,
  };
}
