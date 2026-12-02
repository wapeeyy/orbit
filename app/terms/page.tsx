import type { Metadata } from "next";
import Legal from "../Legal";

export const metadata: Metadata = { title: "Terms — ORBIT", alternates: { canonical: "/terms" }, description: "The rules for using ORBIT, the free trial and paid plans." };

export default function Terms() {
  return (
    <Legal title="Terms of Use" updated="December 2, 2026">
      <h2>1. What ORBIT is</h2>
      <p>
        ORBIT is a data and analysis tool for Solana tokens. Scores, reads, picks, &quot;OK&quot; and &quot;ORBIT Verified&quot; labels and alerts
        are automated readings of public data. They are <b>not financial advice</b>, not a signal service and not a promise that a
        coin is safe or will go up. Crypto, and meme coins above all, are very risky: you can lose all of your money. Every
        decision is yours.
      </p>

      <h2>2. Who can use it</h2>
      <p>You must be 18 or older and allowed to use crypto services where you live.</p>

      <h2>3. Free trial</h2>
      <p>
        The free 7-day Pro trial needs only a wallet signature: no card and no payment. It does not renew into a paid plan. One trial
        per wallet, per device, and a limited number per network. We may refuse or end trials that look like abuse (for example
        many throw-away wallets).
      </p>

      <h2>4. Paid plans and offers</h2>
      <ul>
        <li>Pro is $23 a month or $230 a year; Ultra is $59 a month or $590 a year, paid in USDC or SOL on Solana.</li>
        <li>Plans do not renew automatically. Access ends when your period ends unless you pay again.</li>
        <li>
          Trial offers (Ultra $5 for the first month during the trial, Pro $10 for the first month within 48 hours after it) are
          once per wallet and only while shown in the app.
        </li>
        <li>
          Your access code is your membership. Anyone who has it can use your plan, so do not share it. We cannot recover a lost
          code without proof of payment.
        </li>
        <li>
          <b>Payments are non-refundable</b>, because crypto payments cannot be reversed. If you paid the wrong amount or your plan
          did not turn on, contact the admin with your transaction ID and we will sort it out.
        </li>
        <li>Prices and features may change; a change never shortens a period you already paid for.</li>
      </ul>

      <h2>5. Your wallet and trades</h2>
      <p>
        ORBIT never holds your funds or keys. Payments and trades (e.g. through Jupiter) are signed by you in your own wallet and
        are final on the blockchain. Check every transaction before you confirm it. Demo trading uses fake SOL only.
      </p>

      <h2>6. Fair use</h2>
      <p>
        Do not resell or share access, scrape or overload the service, or try to get around plan limits. We may suspend access
        that breaks these rules.
      </p>

      <h2>7. No guarantee</h2>
      <p>
        Data comes from third parties and can be late, wrong or missing. ORBIT is provided &quot;as is&quot;, and may sometimes be down. To
        the extent the law allows, ORBIT is not liable for trading losses or for more than what you paid us in the last 3 months.
      </p>

      <h2>8. Changes</h2>
      <p>We may update these terms; the date at the top shows the latest version. Using ORBIT after a change means you accept it.</p>
    </Legal>
  );
}
