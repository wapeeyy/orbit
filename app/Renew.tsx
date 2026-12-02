"use client";

import { useEffect, useState } from "react";
import { getKey, keyExpiry, onKeyChange } from "./key";

const DAY = 86_400_000;
/** Show the renew nudge this long before a paid code ends (there is no auto-renew) */
export const RENEW_WINDOW = 3 * DAY;

function payload(key: string | null): { exp?: number; tier?: string; trial?: boolean } | null {
  if (!key) return null;
  try {
    return JSON.parse(atob(key.split(".")[0].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

/** A paid code that ends within RENEW_WINDOW (trials and lifetime codes have their own flows) */
export function renewDue(key = getKey()): { exp: number; tier: "pro" | "ultra" } | null {
  const exp = keyExpiry(key);
  const p = payload(key);
  if (!exp || !p || p.trial || exp > Date.UTC(2090, 0, 1)) return null;
  const left = exp - Date.now();
  if (left <= 0 || left > RENEW_WINDOW) return null;
  return { exp, tier: p.tier === "ultra" ? "ultra" : "pro" };
}

export function useRenewDue() {
  const [due, setDue] = useState<ReturnType<typeof renewDue>>(null);
  useEffect(() => {
    const sync = () => setDue(renewDue());
    sync();
    const t = setInterval(sync, 60_000);
    const off = onKeyChange(sync);
    return () => {
      clearInterval(t);
      off();
    };
  }, []);
  return due;
}

export const leftText = (ms: number) => (ms < DAY ? `${Math.max(1, Math.round(ms / 3_600_000))} hours` : `${Math.ceil(ms / DAY)} days`);

/** Top-of-app nudge in the last 3 days of a paid plan; tap → Pro tab with the payment box open */
export default function RenewBanner({ onRenew }: { onRenew: () => void }) {
  const due = useRenewDue();
  if (!due) return null;
  const name = due.tier === "ultra" ? "Ultra" : "Pro";
  return (
    <div className="trial-banner offer" role="button" onClick={onRenew}>
      <span>
        ORBIT {name} ends in <b>{leftText(due.exp - Date.now())}</b> · no auto-renew
      </span>
      <span className="trial-cta">Renew →</span>
    </div>
  );
}
