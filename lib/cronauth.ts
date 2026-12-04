import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Scheduler routes (/api/cron, /api/picks/refresh). When env CRON_SECRET is set, the caller must send
 * "Authorization: Bearer <CRON_SECRET>" (compared in constant time). When it is not set, anyone may call
 * them, as before, so alerts keep running while the schedulers are being switched over.
 */
export function cronAllowed(req: Request, secret = process.env.CRON_SECRET): boolean {
  if (!secret) return true;
  const h = req.headers.get("authorization") ?? "";
  const got = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!got) return false;
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
