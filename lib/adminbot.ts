import { randomBytes, timingSafeEqual } from "node:crypto";
import { kvGet, kvPipeline } from "./kv";
import { SITE } from "./telegram";

// Read-only admin link (for the owner's AI bot, or anyone the owner trusts): /admin?token=…
// opens the same admin page the owner sees, minus the tools that change anything.
// The same token also works on /api/admin (the page's JSON) and /api/admin/feed (summary).
// The token is random, stored in the database, and can be rotated or turned off from /admin.
const K = "admin:bottoken";

export const botLink = (token: string) => `${SITE}/admin?token=${token}`;
export const getBotToken = () => kvGet(K);
export async function newBotToken() {
  const t = randomBytes(24).toString("base64url");
  await kvPipeline([["SET", K, t]]);
  return t;
}
export const dropBotToken = () => kvPipeline([["DEL", K]]);

export async function checkBotToken(given: string | null) {
  if (!given) return false;
  const t = await getBotToken();
  if (!t) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(t);
  return a.length === b.length && timingSafeEqual(a, b);
}
