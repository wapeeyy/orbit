import type { Metadata } from "next";
import Legal from "../Legal";

export const metadata: Metadata = { title: "Privacy — ORBIT", alternates: { canonical: "/privacy" }, description: "What ORBIT collects, why, and what it never asks for." };

export default function Privacy() {
  return (
    <Legal title="Privacy Policy" updated="December 2, 2026">
      <h2>The short version</h2>
      <p>
        ORBIT has no accounts, no passwords and no email sign-up. We never ask for your seed phrase or private key, we never hold
        your funds, and we do not sell your data.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <b>Your wallet address and a signature</b>, when you start the free trial. Signing proves you own the wallet; it is free
          and cannot move funds. We store the wallet so each wallet gets one trial.
        </li>
        <li>
          <b>A random device ID</b> (made in your browser) and a <b>count of trials per network (IP address)</b>, to stop people
          farming free trials. The IP count expires after 30 days.
        </li>
        <li>
          <b>Payments</b>: the public Solana transaction (payer wallet, amount, plan) and the country your request came from, so we can
          activate your plan and keep accounts of sales.
        </li>
        <li>
          <b>Visits</b>: one anonymous count per browser session, with the random device ID and where you came from (e.g. X,
          TikTok, direct). No cookies are used for this.
        </li>
        <li>
          <b>Telegram</b> (Ultra, only if you connect it): your Telegram chat ID and your alert settings, so the bot can send you
          alerts.
        </li>
        <li>
          <b>Alerts &amp; smart-money watchlist</b>: the coins, prices and wallet addresses you ask us to watch.
        </li>
      </ul>

      <h2>What stays on your device</h2>
      <p>
        Your access code, demo trading balance and trades, watchlist and app settings are saved in your browser&apos;s local storage.
        Clearing your browser data removes them; keep a copy of your access code.
      </p>

      <h2>Services we use</h2>
      <p>
        ORBIT runs on Vercel (hosting) and Upstash (database). Market and on-chain data come from DexScreener, GeckoTerminal,
        Helius, RugCheck and Jupiter; the coin addresses you look at are sent to them to fetch data. Telegram delivers alerts if
        you connect it. When you pay or trade, your own wallet app (Phantom, Solflare…) signs the transaction, and Solana
        transactions are public by design.
      </p>

      <h2>How long we keep it</h2>
      <p>
        Trial and payment records are kept up to about 13 months to prevent abuse and for our accounts. Anonymous visit counts are
        kept as daily totals. You can ask us to delete your Telegram link or watchlist at any time.
      </p>

      <h2>Your choices</h2>
      <p>
        You can use the free version without signing anything. To see or delete what we hold about your wallet or Telegram,
        message the admin below. ORBIT is not meant for anyone under 18.
      </p>

      <h2>Changes</h2>
      <p>If this policy changes, the date at the top changes too.</p>
    </Legal>
  );
}
