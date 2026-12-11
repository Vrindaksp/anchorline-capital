import { NextRequest, NextResponse } from "next/server";
import { runCycle } from "@/lib/agent";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const header = req.headers.get("authorization");
  return header === `Bearer ${secret}` || req.headers.get("x-cron-secret") === secret || req.nextUrl.searchParams.get("secret") === secret;
}

// Vercel Cron (GET) — requires CRON_SECRET
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await runCycle("cron", req.nextUrl.searchParams.get("dry") === "1", req.nextUrl.searchParams.get("asof") || undefined));
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: (e as Error).message.startsWith("busy") ? 429 : 500 });
  }
}

// Dashboard "Run Cycle Now" (POST) — same-origin only, or with the secret
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  const sameOrigin = origin && new URL(origin).host === req.headers.get("host");
  if (!sameOrigin && !authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await runCycle(sameOrigin ? "manual" : "cron"));
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: (e as Error).message.startsWith("busy") ? 429 : 500 });
  }
}
