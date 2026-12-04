import { NextResponse } from "next/server";
import { getMarket } from "@/lib/dex";
import { getHolders, isValidMint } from "@/lib/holders";
import { canView } from "@/lib/auth";
import { kvConfigured, kvGet, kvPipeline } from "@/lib/kv";

// scan result per CA, shared for 90 s (after the access check) so repeat scans skip the Helius work
const TTL_SEC = 90;

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request) {
  const ca = new URL(req.url).searchParams.get("ca")?.trim() ?? "";
  if (!isValidMint(ca)) {
    return NextResponse.json({ error: "Invalid CA — must be a Solana address (base58, 32 bytes)." }, { status: 400 });
  }
  if (!canView(req, ca)) {
    return NextResponse.json({ error: "A subscription is required to scan this coin", locked: true }, { status: 402 });
  }

  const key = `tok:${ca}`;
  if (kvConfigured()) {
    const hit = await kvGet(key).catch(() => null);
    if (hit) return new NextResponse(hit, { headers: { "content-type": "application/json", "x-cache": "hit" } });
  }

  let market = null;
  let marketError: string | null = null;
  try {
    market = await getMarket(ca);
  } catch (e) {
    marketError = (e as Error).message;
  }

  let holders = null;
  let holdersError: string | null = null;
  try {
    holders = await getHolders(ca, market?.pairAddresses ?? {});
  } catch (e) {
    holdersError = (e as Error).message;
  }

  if (!market && !holders) {
    return NextResponse.json(
      { error: holdersError ?? marketError ?? "Token not found." },
      { status: 502 },
    );
  }
  const body = JSON.stringify({ ca, market, marketError, holders, holdersError });
  // only complete scans are shared; a partial one (an upstream failed) is tried again next time
  if (kvConfigured() && market && holders) await kvPipeline([["SET", key, body, "EX", TTL_SEC]]).catch(() => null);
  return new NextResponse(body, { headers: { "content-type": "application/json" } });
}
