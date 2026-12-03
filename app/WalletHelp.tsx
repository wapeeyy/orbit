"use client";

import { useEffect, useState } from "react";
import { copyText, hereUrl, inAppBrowser, openOutside, walletLinks } from "./wallet";

/** In-app browser notice (X / Instagram / Facebook / Telegram): wallets can't connect inside these */
export function useInApp() {
  const [app, setApp] = useState<string | null>(null);
  useEffect(() => setApp(inAppBrowser()), []);
  return app;
}

/**
 * Open ORBIT in a wallet app's browser, or copy the link for Safari / Chrome.
 * `app` = the in-app browser's name when we're inside one, else null (no wallet found in this browser).
 */
export function WalletHelp({ app, what = "start the trial" }: { app: string | null; what?: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const links = walletLinks();
  const copy = async () => {
    const ok = await copyText(hereUrl());
    setCopied(ok);
    setTimeout(() => setCopied(null), 2500);
  };
  return (
    <div className="wallet-help" role="note">
      <b>Open in Phantom or your normal browser</b>
      <p className="small muted">
        {app
          ? `The ${app} browser can't connect a wallet. To ${what}, open ORBIT in your wallet app, or copy the link into Safari / Chrome.`
          : `No wallet found in this browser. To ${what}, open ORBIT inside your wallet app, or use a browser with a wallet extension.`}
      </p>
      <div className="wallet-help-btns">
        <a className="buy-link primary" href={links.phantom} onClick={(e) => openOutside(links.phantom, e)}>Open in Phantom</a>
        <button type="button" className="buy-link" onClick={copy}>
          {copied === true ? "Link copied" : copied === false ? "Copy failed, hold the address bar" : "Copy link"}
        </button>
      </div>
      <div className="wallet-help-more small muted">
        Other wallets:{" "}
        <a href={links.solflare} onClick={(e) => openOutside(links.solflare, e)}>Solflare</a>{" · "}
        <a href={links.backpack} onClick={(e) => openOutside(links.backpack, e)}>Backpack</a>
      </div>
    </div>
  );
}
