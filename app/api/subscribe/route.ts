import { NextResponse } from "next/server";
import { keyFrom, readSignedKey, signKey, verifyKey } from "@/lib/auth";
import { kvConfigured, kvGet, kvPipeline, setOnce } from "@/lib/kv";
import { subId, type TgSub } from "@/lib/telegram";
import { PROMO_HOURS } from "@/lib/trial";
import { countryOf, logEvent } from "@/lib/events";
import { DAYS, findByReference, isPlan, payConfig, plans, refFromSecret, solUsd, USDC_MINT, verifyPayment, type Payment, type PlanId } from "@/lib/pay";

export const dynamic = "force-dynamic";
const nocache = { "cache-control": "no-store" };

/** Price & wallet for the Subscribe page, plus access-code status (x-orbit-key header) */
export async function GET(req: Request) {
  const { wallet, priceUsdc, priceRm } = payConfig();
  let priceSol: number | null = null;
  let sol: number | null = null;
  try {
    sol = await solUsd();
    priceSol = Math.ceil((priceUsdc / sol) * 10_000) / 10_000;
  } catch {}
  const key = keyFrom(req);
  return NextResponse.json(
    {
      ready: !!wallet,
      txidClaims: kvConfigured(), // pasting a TxID needs a database to stop double claims
      wallet,
      priceRm,
      priceUsdc,
      priceSol,
      solUsd: sol,
      usdcMint: USDC_MINT,
      days: DAYS,
      plans: plans(),
      active: key ? { exp: key.exp, tier: key.tier ?? "pro", trial: !!key.trial } : null,
      trials: kvConfigured(),
    },
    { headers: nocache },
  );
}

/**
 * Issue an access code for a payment.
 * Deterministic: the same payment always yields the same code, and a payment only extends a code
 * if it is newer than the last payment already counted in that code (no replay stacking).
 */
function issue(req: Request, pay: Payment, signature: string) {
  const current = verifyKey(req.headers.get("x-orbit-key"));
  const sameTier = (current?.tier ?? "pro") === pay.tier;
  // a newer payment on the same plan extends the code; a different plan (upgrade) starts a fresh code
  const stacks = current && sameTier && (current.t ?? 0) < pay.at;
  if (current && sameTier && !stacks) {
    // This payment is already counted (or older) — keep the current code
    return { key: req.headers.get("x-orbit-key")!.trim(), exp: current.exp, days: 0, usd: pay.usd };
  }
  const exp = Math.max(pay.at, stacks ? current!.exp : 0) + pay.days * 86_400_000;
  const key = signKey({ exp, id: signature.slice(0, 12), t: pay.at, tier: pay.tier });
  return { key, exp, days: pay.days, usd: pay.usd, tier: pay.tier };
}

/**
 * A renewal issues a new code, and the Telegram link is keyed on the code. Move the link to the new code
 * so a renewing Ultra member keeps alerts and the Ultra group (otherwise the old link expires and the
 * cron would tell them Ultra ended and remove them from the group).
 */
async function carryTelegram(oldKey: string | null, newKey: string, exp: number) {
  if (!oldKey || !kvConfigured()) return;
  const from = subId(oldKey);
  const to = subId(newKey);
  if (from === to) return;
  const raw = await kvGet(`tgsub:${from}`);
  if (!raw) return;
  const s = JSON.parse(raw) as TgSub;
  s.exp = exp;
  await kvPipeline([
    ["SET", `tgsub:${to}`, JSON.stringify(s)],
    ["SADD", "tgsubs", to],
    ["SET", `tgkey:${to}`, newKey, "PX", Math.max(60_000, exp - Date.now())],
    ...(s.chat ? [["SET", `tgchat:${s.chat}`, to]] : []),
    ["DEL", `tgsub:${from}`],
    ["SREM", "tgsubs", from],
  ]);
}

/** Issue the code and record the payment once (a repeat claim of the same payment is not logged again) */
async function issueAndLog(req: Request, pay: Payment, signature: string, plan: PlanId) {
  const out = issue(req, pay, signature);
  if (out.days > 0 && pay.tier === "ultra") await carryTelegram(req.headers.get("x-orbit-key")?.trim() || null, out.key, out.exp).catch(() => {});
  if (out.days > 0 && kvConfigured() && (await setOnce(`logged:${signature}`, "1", 400 * 86400)))
    await logEvent({ type: "payment", at: pay.at, plan, tier: pay.tier, usd: Math.round(pay.usd * 100) / 100, days: pay.days, payer: pay.payer, tx: signature, country: countryOf(req) });
  return out;
}

/** Claim: { secret } (Solana Pay QR / wallet button) or { signature } (needs the database). */
export async function POST(req: Request) {
  const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: nocache });
  let body: { secret?: string; signature?: string; plan?: string; trial?: string };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid request");
  }

  const plan: PlanId = isPlan(body.plan) ? body.plan : "pro-month";
  // $10 first month: only for a finished trial, within 48 h of its end, once per wallet
  let promoWallet: string | null = null;
  let promoKey = "promo";
  if (plan === "ultra-trial") {
    // $5 Ultra month: only while the free trial is still running (1 h grace), once per wallet
    const t = readSignedKey(body.trial);
    if (!t?.trial || !t.w) return fail("This offer is only for people on the free trial.", 403);
    if (Date.now() > t.exp + 3_600_000) return fail("Your trial has ended, so the $5 Ultra offer has too.", 403);
    promoWallet = t.w;
    promoKey = "ultratrial";
  }
  if (plan === "pro-promo") {
    const t = readSignedKey(body.trial);
    if (!t?.trial || !t.w) return fail("This offer is only for people who finished the free trial.", 403);
    if (Date.now() > t.exp + PROMO_HOURS * 3_600_000) return fail("This offer has ended. Pro is $23 / month.", 403);
    promoWallet = t.w;
  }
  const promoOnce = async (signature: string) => {
    if (!promoWallet) return true;
    if (!kvConfigured()) return false;
    if (await setOnce(`${promoKey}:${promoWallet}`, signature, 400 * 86400)) return true;
    return (await kvGet(`${promoKey}:${promoWallet}`)) === signature; // the same payment claimed again
  };
  try {
    if (body.secret) {
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(body.secret)) return fail("Invalid payment session");
      const signature = await findByReference(refFromSecret(body.secret));
      if (!signature) return NextResponse.json({ pending: true }, { headers: nocache });
      const pay = await verifyPayment(signature, plan);
      if (Date.now() - pay.at > pay.days * 86_400_000) return fail("This payment has already expired");
      if (!(await promoOnce(signature))) return fail("The trial offer was already used for this wallet.", 409);
      return NextResponse.json(await issueAndLog(req, pay, signature, plan), { headers: nocache });
    }

    const signature = body.signature?.trim() ?? "";
    if (!kvConfigured()) {
      return fail("To pay from an exchange, send to your Phantom/Solflare wallet first, then pay with the QR code / wallet button.", 503);
    }
    if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature)) return fail("Invalid transaction ID");
    const pay = await verifyPayment(signature, plan);
    // A pasted TxID is public, so each one can only be claimed once
    const first = await setOnce(`used:${signature}`, JSON.stringify({ payer: pay.payer, at: Date.now() }), 400 * 86400);
    if (!first) return fail("This transaction has already been used. If this was your payment, re-enter your access code.", 409);
    if (!(await promoOnce(signature))) return fail("The trial offer was already used for this wallet.", 409);
    return NextResponse.json(await issueAndLog(req, pay, signature, plan), { headers: nocache });
  } catch (e) {
    return fail((e as Error).message, 400);
  }
}
