import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runAllJobs } from "@/server/jobs";

export const maxDuration = 60;

/** Background job runner (Vercel Cron / external scheduler). Requires Bearer JOB_SECRET or CRON_SECRET. */
async function handle(req: Request) {
  const secret = process.env.CRON_SECRET || process.env.JOB_SECRET;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!secret || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const r = await runAllJobs();
  // A job that errored is reported as an error, never as a healthy run.
  return NextResponse.json(r, { status: r.ok ? 200 : 500 });
}
export const GET = handle;
export const POST = handle;
