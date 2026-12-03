"use client";

import { useEffect, useState } from "react";
import { inAppBrowser } from "./wallet";

// closed by the user: hidden for 7 days (old builds stored "1": treat as closed now)
const DISMISS = "orbit.install.dismissed";
const HIDE_MS = 7 * 86_400_000;
function dismissedRecently(): boolean {
  try {
    const v = localStorage.getItem(DISMISS);
    if (!v) return false;
    let at = Number(v);
    if (!(at > 1e12)) {
      at = Date.now();
      localStorage.setItem(DISMISS, String(at));
    }
    return Date.now() - at < HIDE_MS;
  } catch {
    return false;
  }
}

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/** Daftar service worker + butang "Install app" (Android/Chrome). iPhone: arahan Add to Home Screen. */
export default function Pwa() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    // in-app browsers (X, Instagram, Facebook, Telegram, LINE) can't install an app
    if (standalone || inAppBrowser() || dismissedRecently()) return;
    const ua = navigator.userAgent;
    const isIos = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    // the Share → Add to Home Screen steps are for Safari only (not Chrome / Firefox / Edge / Google app on iPhone)
    const iosSafari = isIos && /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|YaBrowser|DuckDuckGo/i.test(ua);
    setIos(iosSafari);
    // Don't greet first-time visitors with a banner: show it on a return visit, or after 40 s on the site
    let visits = 0;
    try {
      visits = Number(localStorage.getItem("orbit.visits") ?? 0) + 1;
      localStorage.setItem("orbit.visits", String(visits));
    } catch {}
    let ready = visits > 1;
    // iOS Safari: instructions. Everywhere else (Android Chrome…): only once the browser offers an install prompt
    let canPrompt = iosSafari;
    const show = () => ready && canPrompt && setHidden(false);
    const t = setTimeout(() => {
      ready = true;
      show();
    }, 40_000);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvt(e as InstallEvent);
      canPrompt = true;
      show();
    };
    const onInstalled = () => setHidden(true);
    show();
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      clearTimeout(t);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  useEffect(() => {
    // keep the page's last buttons reachable above the banner
    document.body.classList.toggle("has-install", !hidden);
    return () => document.body.classList.remove("has-install");
  }, [hidden]);

  if (hidden) return null;
  const close = () => {
    setHidden(true);
    try {
      localStorage.setItem(DISMISS, String(Date.now()));
    } catch {}
  };

  return (
    <div className="install">
      <img src="/icon-192.png" alt="" />
      <div>
        <b>Install the ORBIT app</b>
        {ios && !evt ? (
          <span className="small muted">
            Tap <b>Share</b> (box with arrow) in Safari → <b>Add to Home Screen</b>
          </span>
        ) : (
          <span className="small muted">Opens full screen from your home screen</span>
        )}
      </div>
      {evt && (
        <button
          className="copy primary"
          onClick={async () => {
            await evt.prompt();
            await evt.userChoice;
            setEvt(null);
            setHidden(true);
          }}
        >
          Install
        </button>
      )}
      <button className="x" onClick={close} aria-label="Close">
        ✕
      </button>
    </div>
  );
}
