import { NextResponse } from "next/server";
import { keyFrom } from "@/lib/auth";
import { checkBotToken } from "@/lib/adminbot";
import { readEvents, readTraffic } from "@/lib/events";
import { kvConfigured } from "@/lib/kv";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Owner (access code) or the read-only admin link (?token= / Bearer): trials, payments and revenue */
export async function GET(req: Request) {
  if (!kvConfigured()) return NextResponse.json({ error: "Database not connected" }, { status: 503 });
  const token = new URL(req.url).searchParams.get("token") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (keyFrom(req)?.id !== "owner" && !(token && (await checkBotToken(token))))
    return NextResponse.json({ error: token ? "Invalid or disabled link" : "Owner only" }, { status: 403 });
  try {
    const [ev, traffic] = await Promise.all([readEvents(), readTraffic(30)]);
    return NextResponse.json({ ...ev, traffic }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
