"use client";

// Wallet access that never throws in browsers without a wallet (X / Telegram / Instagram in-app browsers).
// In-app browsers sometimes inject a half wallet object, or connect() resolves to true / a string,
// and `"publicKey" in x` on a non-object throws "e is not an Object". Everything here checks first.

type PK = { toString(): string };
export type Provider = {
  publicKey?: PK | null;
  connect: () => Promise<unknown>;
  signMessage: (m: Uint8Array, enc?: string) => Promise<{ signature: Uint8Array } | Uint8Array>;
  signAndSendTransaction?: (tx: unknown) => Promise<{ signature: string } | string>;
};

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isProvider = (x: unknown): x is Provider =>
  isObj(x) && typeof x.connect === "function" && typeof x.signMessage === "function";

/** Phantom, Solflare, Backpack or any injected Solana wallet; null when there is none (or only a broken stub) */
export function walletProvider(): Provider | null {
  if (typeof window === "undefined") return null;
  try {
    const w = window as unknown as Record<string, unknown>;
    const phantom = isObj(w.phantom) ? w.phantom.solana : undefined;
    const backpack = isObj(w.backpack) ? (w.backpack.solana ?? w.backpack) : undefined;
    for (const p of [phantom, w.solflare, backpack, w.solana]) if (isProvider(p)) return p;
  } catch {}
  return null;
}

/** The connected wallet address, whatever shape connect() returned */
export function publicKeyOf(res: unknown, p: Provider): string | null {
  const pick = (x: unknown): string | null => {
    if (!isObj(x) || !("publicKey" in x)) return null;
    const k = x.publicKey;
    if (k == null) return null;
    const s = typeof k === "string" ? k : isObj(k) && typeof k.toString === "function" ? k.toString() : null;
    return s && s !== "[object Object]" ? s : null;
  };
  return pick(res) ?? pick(p);
}

/** X / Facebook / Instagram / Telegram / LINE in-app browser (no wallet can be injected there) */
export function inAppBrowser(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent || "";
  if (/Twitter/i.test(ua)) return "X";
  if (/Instagram/i.test(ua)) return "Instagram";
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return "Facebook";
  if (/Telegram/i.test(ua)) return "Telegram";
  if (/\bLine\//i.test(ua)) return "LINE";
  try {
    if (document.body.classList.contains("in-tg") || sessionStorage.getItem("orbit.tg") === "1") return "Telegram";
  } catch {}
  return null;
}

/** This page with the Subscribe tab open, without the Telegram launch data */
export function hereUrl(): string {
  try {
    const u = new URL(window.location.href);
    u.hash = "";
    u.searchParams.set("tab", "sub");
    return u.toString();
  } catch {
    return "https://www.orbitonsol.com/?tab=sub";
  }
}

/** Deep links that open ORBIT inside the wallet app's own browser */
export function walletLinks() {
  const here = encodeURIComponent(hereUrl());
  const ref = encodeURIComponent(window.location.origin);
  return {
    phantom: `https://phantom.app/ul/browse/${here}?ref=${ref}`,
    solflare: `https://solflare.com/ul/v1/browse/${here}?ref=${ref}`,
    backpack: `https://backpack.app/ul/v1/browse/${here}?ref=${ref}`,
  };
}

/** Telegram's webview keeps https links inside itself; openLink hands them to the phone so the wallet app opens */
export function openOutside(url: string, e?: { preventDefault(): void }) {
  const tg = (window as unknown as { Telegram?: { WebApp?: { openLink?: (u: string) => void } } }).Telegram?.WebApp;
  if (typeof tg?.openLink === "function") {
    e?.preventDefault();
    try {
      tg.openLink(url);
      return;
    } catch {}
  }
  if (e) return; // the <a href> does the rest
  window.location.href = url;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  try {
    const t = document.createElement("textarea");
    t.value = text;
    t.setAttribute("readonly", "");
    t.style.position = "fixed";
    t.style.opacity = "0";
    document.body.appendChild(t);
    t.select();
    t.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  } catch {
    return false;
  }
}

/** True when the wallet says the user said no */
export const userCancelled = (e: unknown) => {
  const m = isObj(e) && typeof e.message === "string" ? e.message : String(e ?? "");
  const code = isObj(e) ? e.code : undefined;
  return code === 4001 || /reject|denied|cancel|declin|closed/i.test(m);
};

/** Send a client error to Sentry (only when NEXT_PUBLIC_SENTRY_DSN is set); users never see raw errors */
let sentry: Promise<typeof import("@sentry/browser") | null> | null = null;
export function reportError(e: unknown, where: string, extra?: Record<string, unknown>) {
  try {
    console.warn(`[orbit] ${where}`, e);
    const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
    if (!dsn) return;
    sentry ??= import("@sentry/browser")
      .then((S) => {
        S.init({ dsn, defaultIntegrations: false, tracesSampleRate: 0 });
        return S;
      })
      .catch(() => null);
    sentry.then((S) =>
      S?.captureException(e instanceof Error ? e : new Error(String(e)), {
        tags: { where, inApp: inAppBrowser() ?? "no", wallet: walletProvider() ? "yes" : "no" },
        extra,
      }),
    );
  } catch {}
}
