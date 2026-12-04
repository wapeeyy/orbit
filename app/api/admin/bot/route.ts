import { NextResponse } from "next/server";
import { keyFrom } from "@/lib/auth";
import { botLink, dropBotToken, getBotToken, newBotToken } from "@/lib/adminbot";
import { kvConfigured } from "@/lib/kv";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
const nocache = { "cache-control": "no-store" };

function owner(req: Request) {
  if (keyFrom(req)?.id !== "owner") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  if (!kvConfigured()) return NextResponse.json({ error: "Database not connected" }, { status: 503 });
  return null;
}

/** Owner: the current AI-bot link (null when off) */
export async function GET(req: Request) {
  const no = owner(req);
  if (no) return no;
  const t = await getBotToken();
  return NextResponse.json({ link: t ? botLink(t) : null }, { headers: nocache });
}

/** Owner: make a new link (the old one stops working) */
export async function POST(req: Request) {
  const no = owner(req);
  if (no) return no;
  return NextResponse.json({ link: botLink(await newBotToken()) }, { headers: nocache });
}

/** Owner: turn the link off */
export async function DELETE(req: Request) {
  const no = owner(req);
  if (no) return no;
  await dropBotToken();
  return NextResponse.json({ link: null }, { headers: nocache });
}
