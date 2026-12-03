"use client";

import bs58 from "bs58";
import { PROMO_HOURS, trialMessage, ultraOfferOpen } from "@/lib/trial";
import { setKey } from "./key";
import { publicKeyOf, reportError, userCancelled, walletProvider } from "./wallet";

// The trial code is kept even after it expires: it unlocks the after-trial offer.
const T = "orbit.trial.v1";
const D = "orbit.device.v1";

export function trialKey(): string | null {
  try {
    return localStorage.getItem(T);
  } catch {
    return null;
  }
}

function payload(k: string | null): { exp: number; t?: number; trial?: boolean } | null {
  if (!k) return null;
  try {
    return JSON.parse(atob(k.split(".")[0].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

/** none | active (days left) | offer (ms left on the $10 offer) | over */
export function trialState(): { s: "none" } | { s: "active"; exp: number; offer: boolean } | { s: "offer"; until: number } | { s: "over" } {
  const p = payload(trialKey());
  if (!p?.trial) return { s: "none" };
  const now = Date.now();
  if (p.exp > now) return { s: "active", exp: p.exp, offer: ultraOfferOpen(p, now) };
  const until = p.exp + PROMO_HOURS * 3_600_000;
  return until > now ? { s: "offer", until } : { s: "over" };
}

function deviceId() {
  try {
    let d = localStorage.getItem(D);
    if (!d) {
      d = crypto.randomUUID();
      localStorage.setItem(D, d);
    }
    return d;
  } catch {
    return "";
  }
}

export { walletLinks, walletProvider } from "./wallet";

export async function startTrial(): Promise<{ ok: true; exp: number } | { ok: false; error: string }> {
  const p = walletProvider();
  if (!p) return { ok: false, error: "no-wallet" };
  try {
    const wallet = publicKeyOf(await p.connect(), p);
    if (!wallet) return { ok: false, error: "Your wallet didn't connect. Open ORBIT in Phantom and try again." };
    const time = new Date().toISOString();
    const res = await p.signMessage(new TextEncoder().encode(trialMessage(wallet, time)), "utf8");
    const sig = res instanceof Uint8Array ? res : res && typeof res === "object" ? res.signature : null;
    if (!(sig instanceof Uint8Array)) throw new Error("signMessage returned no signature");
    const r = await fetch("/api/trial", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet, time, signature: bs58.encode(sig), device: deviceId() }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: typeof j.error === "string" ? j.error : "Couldn't start the trial. Please try again." };
    try {
      localStorage.setItem(T, j.key);
    } catch {}
    setKey(j.key);
    return { ok: true, exp: j.exp };
  } catch (e) {
    if (userCancelled(e)) return { ok: false, error: "Request cancelled in the wallet." };
    reportError(e, "startTrial");
    return { ok: false, error: "Couldn't start the trial here. Open ORBIT in Phantom or your normal browser and try again." };
  }
}
