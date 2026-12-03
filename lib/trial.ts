// Shared by the browser (what the wallet signs) and /api/trial (rebuilds and checks it)
export const TRIAL_DAYS = 7;
export const PROMO_USD = 10; // first Pro month after a trial
export const PROMO_HOURS = 48; // offer window after the trial ends
export const TRIAL_ULTRA_USD = 5; // upgrade to Ultra for one month, only while the trial is running
export const ULTRA_OFFER_FROM_H = 72; // the $5 Ultra offer opens on day 3 of the trial…
export const ULTRA_OFFER_LAST_H = 48; // …and is always open in the trial's last 2 days

/** $5 Ultra offer window: from trial start + 72 h (or the last 48 h, whichever is first) until the trial ends.
 *  start = the server's trial start time (signed into the trial key as `t`). */
export function ultraOfferOpen(trial: { t?: number; exp: number } | null | undefined, now = Date.now(), graceMs = 0): boolean {
  if (!trial?.exp) return false;
  const start = trial.t ?? trial.exp - TRIAL_DAYS * 86_400_000;
  const opens = Math.min(start + ULTRA_OFFER_FROM_H * 3_600_000, trial.exp - ULTRA_OFFER_LAST_H * 3_600_000);
  return now >= opens && now <= trial.exp + graceMs;
}

export const trialMessage = (wallet: string, time: string) =>
  `ORBIT — start my free ${TRIAL_DAYS}-day Pro trial.\n\nWallet: ${wallet}\nTime: ${time}\n\nSigning is free and does not move any funds.`;
