import { createECDH, createHash } from "node:crypto";
import webpush, { type PushSubscription } from "web-push";

/**
 * VAPID keys for Web Push. Set VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY to choose your own; otherwise they are
 * derived from ORBIT_SECRET (nothing to configure). Changing the secret means phones must turn reminders on again.
 */
let cached: { publicKey: string; privateKey: string } | null = null;
export function vapidKeys() {
  if (cached) return cached;
  const pub = process.env.VAPID_PUBLIC_KEY?.trim();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (pub && priv) return (cached = { publicKey: pub, privateKey: priv });
  const seed = process.env.ORBIT_SECRET || process.env.HELIUS_API_KEY;
  if (!seed) return null;
  const d = createHash("sha256").update("orbit-vapid:" + seed).digest();
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(d);
  return (cached = { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: d.toString("base64url") });
}

export type PushPayload = { title: string; body: string; url: string; tag?: string };

/** Send one notification. Returns "gone" when the phone unsubscribed (remove it), else true/false. */
export async function sendPush(sub: PushSubscription, p: PushPayload): Promise<boolean | "gone"> {
  const k = vapidKeys();
  if (!k) return false;
  try {
    await webpush.sendNotification(sub, JSON.stringify(p), {
      vapidDetails: { subject: "https://www.orbitonsol.com", publicKey: k.publicKey, privateKey: k.privateKey },
      TTL: 86_400,
    });
    return true;
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    return code === 404 || code === 410 ? "gone" : false;
  }
}

export const pushId = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex").slice(0, 16);
