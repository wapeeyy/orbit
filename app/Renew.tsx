"use client";

import { useEffect, useState } from "react";
import { api, getKey, keyExpiry, onKeyChange } from "./key";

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

/** A paid code (not a trial, not lifetime): can turn on renewal reminders */
export function paidCode(key = getKey()) {
  const exp = keyExpiry(key);
  const p = payload(key);
  return !!exp && !!p && !p.trial && exp > Date.now() && exp < Date.UTC(2090, 0, 1);
}

type RemindState = {
  ready: boolean;
  telegram?: { ready: boolean; connected: boolean; viaAlerts: boolean; link: string | null };
  push?: { publicKey: string | null; devices: number };
};

const b64ToBytes = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

/** Pro tab: turn on reminders 3 days and 1 day before the plan ends (phone notification and/or Telegram) */
export function RemindCard() {
  const [s, setS] = useState<RemindState | null>(null);
  const [here, setHere] = useState<"on" | "off" | "unsupported" | "ios" | "denied">("off");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = () =>
    api("/api/remind")
      .then((r) => r.json())
      .then(setS)
      .catch(() => setS({ ready: false }));

  useEffect(() => {
    load();
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setHere(ios && !standalone ? "ios" : "unsupported");
      if (Notification.permission === "denied") return setHere("denied");
      const reg = await navigator.serviceWorker.getRegistration();
      setHere((await reg?.pushManager.getSubscription()) ? "on" : "off");
    })().catch(() => {});
  }, []);

  const turnOn = async () => {
    if (!s?.push?.publicKey) return;
    setBusy(true);
    setMsg(null);
    try {
      if ((await Notification.requestPermission()) !== "granted") {
        setHere("denied");
        return;
      }
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(s.push.publicKey) }));
      const r = await api("/api/remind", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subscription: sub.toJSON() }) });
      if (!r.ok) throw new Error((await r.json()).error ?? "Couldn't turn on");
      setHere("on");
      setMsg("On. You'll get a notification 3 days and 1 day before your plan ends.");
      load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await api("/api/remind", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe();
      }
      setHere("off");
      setMsg(null);
      load();
    } finally {
      setBusy(false);
    }
  };

  const tgOff = async () => {
    await api("/api/remind", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ telegram: true }) });
    load();
  };

  if (s && !s.ready) return null;
  const tg = s?.telegram;
  return (
    <div className="card tg-card">
      <div className="section-head">
        <h3>Renewal reminders</h3>
      </div>
      <p className="small muted">ORBIT doesn&apos;t renew automatically. Get a reminder 3 days and 1 day before your plan ends, with a link to pay.</p>
      {!s ? (
        <p className="muted small">Checking…</p>
      ) : (
        <>
          <span className="label">This phone</span>
          <div className="tg-row">
            {here === "on" ? (
              <>
                <span className="up">Notifications on</span>
                <button className="buy-link" disabled={busy} onClick={turnOff}>Turn off</button>
              </>
            ) : here === "ios" ? (
              <span className="muted small">On iPhone, add ORBIT to your Home Screen first (Safari → Share → Add to Home Screen), open it from there, then turn this on.</span>
            ) : here === "unsupported" ? (
              <span className="muted small">This browser can&apos;t show notifications. Use Telegram below.</span>
            ) : here === "denied" ? (
              <span className="muted small">Notifications are blocked for ORBIT. Allow them in your browser / phone settings, then reload.</span>
            ) : (
              <button className="tier-btn tg-btn" disabled={busy || !s.push?.publicKey} onClick={turnOn}>
                {busy ? "Turning on…" : "Turn on notifications"}
              </button>
            )}
          </div>
          <span className="label">Telegram</span>
          <div className="tg-row">
            {!tg?.ready ? (
              <span className="muted small">Telegram reminders are being switched on. Check back soon.</span>
            ) : tg.connected ? (
              <>
                <span className="up">Connected</span>
                {tg.viaAlerts ? <span className="muted small">through your Telegram alerts</span> : <button className="buy-link" onClick={tgOff}>Turn off</button>}
              </>
            ) : (
              <>
                <a className="tier-btn tg-btn" href={tg.link ?? "#"} target="_blank" rel="noreferrer" onClick={() => setTimeout(load, 8000)}>
                  Connect Telegram
                </a>
                <span className="muted small">Opens the ORBIT bot — tap Start.</span>
              </>
            )}
          </div>
          {msg && <p className="muted small">{msg}</p>}
        </>
      )}
    </div>
  );
}
