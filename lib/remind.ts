import { verifyKey } from "./auth";
import { kvConfigured, kvGet, kvPipeline, setOnce } from "./kv";
import { sendPush, type PushPayload } from "./push";
import { SITE, subId, tgReady, tgSend, type TgSub } from "./telegram";
import type { PushSubscription } from "web-push";

// Renewal reminders (there is no auto-renew): 3 days and 1 day before a paid code ends.
// Channels: Telegram (Ultra alerts chat, or a reminder-only link for Pro) and Web Push to the installed app.
// Everything is keyed on codeId = subId(access code), the same id the Telegram link already uses.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LIFETIME = Date.UTC(2090, 0, 1);

/** Pro (or Ultra) reminder-only Telegram link */
export type TgRemind = { chat: number; exp: number; tier: "pro" | "ultra" };
/** Phones / browsers that turned on renewal notifications for this code */
export type PushRec = { exp: number; tier: "pro" | "ultra"; subs: (PushSubscription & { id: string })[] };

const once = (key: string, ttlSec: number) => setOnce(key, "1", ttlSec).catch(() => false);
const name = (tier: "pro" | "ultra") => (tier === "ultra" ? "Ultra" : "Pro");
export const renewUrl = (src: string) => `${SITE}/?tab=sub&renew=1&src=${src}`;
const stageOf = (exp: number) => {
  const left = exp - Date.now();
  return left <= 0 ? 0 : left <= DAY ? 1 : left <= 3 * DAY ? 3 : 0;
};
const when = (exp: number) => {
  const left = exp - Date.now();
  return left <= DAY ? `in ${Math.max(1, Math.round(left / HOUR))} hours` : `in ${Math.ceil(left / DAY)} days`;
};
const tgText = (tier: "pro" | "ultra", exp: number) =>
  `<b>Your ORBIT ${name(tier)} ends ${when(exp)}</b> (${new Date(exp).toUTCString().slice(5, 22)} UTC).\nThere's no auto-renew. Renew now with USDC or SOL to keep ${tier === "ultra" ? "your alerts, followed wallets and the Ultra group" : "full ORBIT Pro"}. Days left on your code carry over.`;
const pushMsg = (tier: "pro" | "ultra", exp: number): PushPayload => ({
  title: `ORBIT ${name(tier)} ends ${when(exp)}`,
  body: "No auto-renew. Tap to renew with USDC or SOL — days left carry over.",
  url: renewUrl("push-remind"),
  tag: "orbit-renew",
});

async function list(set: string) {
  const [ids] = (await kvPipeline([["SMEMBERS", set]])) as [string[] | null];
  return ids ?? [];
}

/** Runs from /api/cron about every minute. Each reminder goes out once per code expiry and stage. */
export async function renewReminders() {
  if (!kvConfigured()) return { skipped: "no database" };
  if (!(await once("remindlock", 50))) return { skipped: "locked" };
  let tg = 0;
  let push = 0;
  const tgOk = tgReady();
  // one Telegram reminder per chat and stage, even if the chat is linked both ways
  const tgOnce = (chat: number, exp: number, stage: number) => once(`remind:tg:${chat}:${exp}:${stage}`, 5 * 86400);

  // Ultra members with Telegram alerts (expired ones are told and removed by the cron tick itself)
  if (tgOk)
    for (const id of await list("tgsubs")) {
      const raw = await kvGet(`tgsub:${id}`);
      if (!raw) continue;
      const s = JSON.parse(raw) as TgSub;
      const stage = stageOf(s.exp);
      if (!s.chat || s.owner || s.exp > LIFETIME || !stage || !(await tgOnce(s.chat, s.exp, stage))) continue;
      if (await tgSend(s.chat, tgText("ultra", s.exp), { text: "Renew Ultra now", url: renewUrl("tg-remind") })) tg++;
    }

  // reminder-only Telegram links (Pro)
  if (tgOk)
    for (const id of await list("tgreminds")) {
      const raw = await kvGet(`tgremind:${id}`);
      if (!raw) {
        await kvPipeline([["SREM", "tgreminds", id]]);
        continue;
      }
      const r = JSON.parse(raw) as TgRemind;
      if (r.exp > LIFETIME) continue;
      if (r.exp < Date.now()) {
        await tgSend(r.chat, `Your ORBIT ${name(r.tier)} has ended and your account is back on Free. Renew any time — it turns on again as soon as the payment is confirmed.`, { text: `Renew ${name(r.tier)}`, url: renewUrl("tg-ended") });
        await kvPipeline([["DEL", `tgremind:${id}`], ["SREM", "tgreminds", id], ["DEL", `tgrchat:${r.chat}`]]);
        continue;
      }
      const stage = stageOf(r.exp);
      if (!stage || !(await tgOnce(r.chat, r.exp, stage))) continue;
      if (await tgSend(r.chat, tgText(r.tier, r.exp), { text: `Renew ${name(r.tier)} now`, url: renewUrl("tg-remind") })) tg++;
    }

  // Web Push
  for (const id of await list("pushsubs")) {
    const raw = await kvGet(`push:${id}`);
    if (!raw) {
      await kvPipeline([["SREM", "pushsubs", id]]);
      continue;
    }
    const rec = JSON.parse(raw) as PushRec;
    if (rec.exp > LIFETIME) continue;
    const ended = rec.exp < Date.now();
    const stage = stageOf(rec.exp);
    if (!ended && (!stage || !(await once(`remind:push:${id}:${rec.exp}:${stage}`, 5 * 86400)))) continue;
    const msg: PushPayload = ended
      ? { title: `ORBIT ${name(rec.tier)} has ended`, body: "Your account is back on Free. Tap to renew with USDC or SOL.", url: renewUrl("push-ended"), tag: "orbit-renew" }
      : pushMsg(rec.tier, rec.exp);
    const keep: PushRec["subs"] = [];
    for (const s of rec.subs) {
      const r = await sendPush(s, msg);
      if (r === true) push++;
      if (r !== "gone") keep.push(s);
    }
    if (ended || !keep.length) await kvPipeline([["DEL", `push:${id}`], ["SREM", "pushsubs", id]]);
    else if (keep.length !== rec.subs.length) await kvPipeline([["SET", `push:${id}`, JSON.stringify({ ...rec, subs: keep })]]);
  }
  return { tg, push };
}

/**
 * A renewal issues a new code. Move everything keyed on the old code to the new one so the member keeps
 * Telegram alerts, the Ultra group and their reminders (otherwise the old links would expire and the
 * member would be told their plan ended although they renewed).
 */
export async function carryCode(oldKey: string | null, newKey: string, exp: number, tier: "pro" | "ultra") {
  if (!oldKey || !kvConfigured()) return;
  const old = verifyKey(oldKey);
  const from = subId(oldKey);
  const to = subId(newKey);
  if (!old || from === to) return;
  const [sub, rem, push] = (await kvPipeline([["GET", `tgsub:${from}`], ["GET", `tgremind:${from}`], ["GET", `push:${from}`]])) as (string | null)[];
  const cmds: (string | number)[][] = [];
  // Ultra alerts link: only Ultra → Ultra (a Pro code must not inherit Ultra alerts)
  if (sub && tier === "ultra" && (old.tier ?? "pro") === "ultra") {
    const s = JSON.parse(sub) as TgSub;
    s.exp = exp;
    cmds.push(
      ["SET", `tgsub:${to}`, JSON.stringify(s)], ["SADD", "tgsubs", to],
      ["SET", `tgkey:${to}`, newKey, "PX", Math.max(60_000, exp - Date.now())],
      ...(s.chat ? [["SET", `tgchat:${s.chat}`, to]] : []),
      ["DEL", `tgsub:${from}`], ["SREM", "tgsubs", from],
    );
  }
  if (rem) {
    const r = JSON.parse(rem) as TgRemind;
    cmds.push(
      ["SET", `tgremind:${to}`, JSON.stringify({ ...r, exp, tier })], ["SADD", "tgreminds", to], ["SET", `tgrchat:${r.chat}`, to],
      ["DEL", `tgremind:${from}`], ["SREM", "tgreminds", from],
    );
  }
  if (push) {
    const p = JSON.parse(push) as PushRec;
    cmds.push(["SET", `push:${to}`, JSON.stringify({ ...p, exp, tier })], ["SADD", "pushsubs", to], ["DEL", `push:${from}`], ["SREM", "pushsubs", from]);
  }
  if (cmds.length) await kvPipeline(cmds);
}
