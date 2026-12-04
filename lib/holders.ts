import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";
import { KNOWN_ADDRESSES, KNOWN_PROGRAMS, SYSTEM_PROGRAM } from "./known";
import { isTimeout, rpcBackoffMaxMs, upstream } from "./net";

export type Holder = {
  rank: number;
  owner: string;
  amount: number; // ui amount
  pct: number; // % of supply
  kind: "wallet" | "excluded";
  label?: string;
};

export type HolderReport = {
  decimals: number;
  supply: number;
  scanned: number; // token accounts inspected (max 20)
  holders: Holder[]; // wallets only, ranked
  excluded: Holder[]; // pools / curves / programs
  top10Pct: number;
  top1Pct: number;
  warning: boolean;
  mintAuthority: string | null; // null = dah revoke (tak boleh cetak token baru)
  freezeAuthority: string | null; // null = dah revoke (tak boleh beku wallet)
};

const WARN_THRESHOLD = 30;

function rpcUrl() {
  const key = process.env.HELIUS_API_KEY;
  if (process.env.SOLANA_RPC_URL) return process.env.SOLANA_RPC_URL; // pilihan: RPC lain (atau ujian)
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  return `https://mainnet.helius-rpc.com/?api-key=${key}`;
}

/**
 * Solana JSON-RPC (Helius). Each request has a time limit (UPSTREAM_TIMEOUT_MS) and the retries after 429 /
 * "deprioritized" wait at most RPC_BACKOFF_MAX_MS in total, so one call can't hold the function for long.
 */
export async function rpc<T>(method: string, params: unknown[] | Record<string, unknown>): Promise<T> {
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    let json: { result?: T; error?: { message?: string } } | null = null;
    try {
      res = await fetch(rpcUrl(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params }),
        cache: "no-store",
        signal: upstream(),
      });
      if (res.ok) json = await res.json();
    } catch (e) {
      if (isTimeout(e)) throw new Error(`RPC ${method} timed out`);
      throw e;
    }
    // 429, or Helius deferring a heavy call (getTokenLargestAccounts on big tokens): wait and retry
    const busy = res.status === 429 || (!!json?.error && /deprioritized|rate limit|too many/i.test(json.error.message ?? ""));
    if (busy) {
      const pause = (res.status === 429 ? 700 : 900) * 2 ** attempt;
      if (attempt < 4 && waited + pause <= rpcBackoffMaxMs()) {
        await new Promise((r) => setTimeout(r, pause));
        waited += pause;
        continue;
      }
    }
    if (!res.ok) throw new Error(`RPC ${method} HTTP ${res.status}`);
    if (json?.error) throw new Error(`RPC ${method}: ${json.error.message}`);
    return json!.result as T;
  }
}

/** Alamat off-curve = PDA = dikawal program (pool, curve, vault), bukan wallet orang. */
export function isOnCurve(address: string): boolean {
  try {
    const bytes = bs58.decode(address);
    if (bytes.length !== 32) return false;
    ed25519.ExtendedPoint.fromHex(bytes);
    return true;
  } catch {
    return false;
  }
}

export function isValidMint(address: string): boolean {
  try {
    return bs58.decode(address).length === 32;
  } catch {
    return false;
  }
}

type AccountInfo = { owner: string; data: unknown; lamports: number } | null;

export async function getHolders(
  mint: string,
  pairAddresses: Record<string, string>,
): Promise<HolderReport> {
  type MintInfo = { supply: string; decimals: number; mintAuthority?: string | null; freezeAuthority?: string | null };
  const [mintRes, largest] = await Promise.all([
    rpc<{ value: { data: { parsed?: { type: string; info: MintInfo } } } | null }>("getAccountInfo", [
      mint,
      { encoding: "jsonParsed" },
    ]),
    rpc<{ value: { address: string; amount: string }[] }>("getTokenLargestAccounts", [mint]),
  ]);
  const mintInfo = mintRes.value?.data?.parsed?.info;
  if (!mintInfo || mintRes.value?.data?.parsed?.type !== "mint") throw new Error("This address is not a token mint");
  const supplyRaw = BigInt(mintInfo.supply);
  const decimals = mintInfo.decimals;
  const accounts = largest.value.slice(0, 20);

  // Token account -> wallet pemilik
  const tokenInfos = await rpc<{ value: AccountInfo[] }>("getMultipleAccounts", [
    accounts.map((a) => a.address),
    { encoding: "jsonParsed" },
  ]);

  // Gabung beberapa token account milik wallet sama
  const byOwner = new Map<string, bigint>();
  accounts.forEach((a, i) => {
    const data = tokenInfos.value[i]?.data as { parsed?: { info?: { owner?: string } } } | undefined;
    const owner = data?.parsed?.info?.owner ?? a.address;
    byOwner.set(owner, (byOwner.get(owner) ?? 0n) + BigInt(a.amount));
  });

  const owners = [...byOwner.keys()];
  // Siapa yang memiliki akaun wallet tu? (System Program = wallet biasa)
  const ownerInfos = await rpc<{ value: AccountInfo[] }>("getMultipleAccounts", [
    owners,
    { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
  ]);

  const pct = (raw: bigint) => (supplyRaw === 0n ? 0 : Number((raw * 1_000_000n) / supplyRaw) / 10_000);
  const ui = (raw: bigint) => Number(raw) / 10 ** decimals;

  const rows: Holder[] = owners.map((owner, i) => {
    const raw = byOwner.get(owner)!;
    const programOwner = ownerInfos.value[i]?.owner;
    let label: string | undefined;

    if (pairAddresses[owner]) label = `Pool ${pairAddresses[owner]}`;
    else if (KNOWN_ADDRESSES[owner]) label = KNOWN_ADDRESSES[owner];
    else if (programOwner && KNOWN_PROGRAMS[programOwner]) label = KNOWN_PROGRAMS[programOwner];
    else if (!isOnCurve(owner)) label = "Program / PDA";
    else if (programOwner && programOwner !== SYSTEM_PROGRAM) label = "Program account";

    return { rank: 0, owner, amount: ui(raw), pct: pct(raw), kind: label ? "excluded" : "wallet", label };
  });

  rows.sort((a, b) => b.pct - a.pct);
  const holders = rows.filter((r) => r.kind === "wallet").map((r, i) => ({ ...r, rank: i + 1 }));
  const excluded = rows.filter((r) => r.kind === "excluded");
  const top10Pct = holders.slice(0, 10).reduce((s, h) => s + h.pct, 0);

  return {
    decimals,
    supply: ui(supplyRaw),
    scanned: accounts.length,
    holders,
    excluded,
    top10Pct,
    top1Pct: holders[0]?.pct ?? 0,
    warning: top10Pct > WARN_THRESHOLD,
    mintAuthority: mintInfo.mintAuthority ?? null,
    freezeAuthority: mintInfo.freezeAuthority ?? null,
  };
}
