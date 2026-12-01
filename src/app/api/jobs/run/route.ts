import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { drainOutbox } from "@/server/workflows/engine";

export const maxDuration = 60;

/** Background job runner (Vercel Cron / external scheduler). Requires Bearer JOB_SECRET or CRON_SECRET. */
async function handle(req: Request) {
  const secret = process.env.CRON_SECRET || process.env.JOB_SECRET;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!secret || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const stats = await drainOutbox({ budgetMs: 40_000 });
  const { runDueSyncs } = await import("@/server/platform/sync");
  const syncs = await runDueSyncs().catch((e) => ({ error: String(e) }));
  const { runScheduledAutomations } = await import("@/server/platform/automations");
  const scheduled = await runScheduledAutomations().catch((e) => ({ error: String(e) }));
  const { runDueWaits } = await import("@/server/platform/automations");
  const waits = await runDueWaits().catch((e) => ({ error: String(e) }));
  const W = await import("@/server/agents/workforce");
  const agentSchedules = await W.enqueueScheduledAgentTasks().catch((e) => ({ error: String(e) }));
  const agents = await W.runAgentTasks({ limit: 3 }).catch((e) => ({ error: String(e) }));
  const { recoverStaleRuns } = await import("@/server/apps/architect");
  const architect = await recoverStaleRuns().catch((e) => ({ error: String(e) }));
  const after = await drainOutbox({ budgetMs: 8_000 });
  const failed = [syncs, scheduled, waits, architect, agentSchedules, agents].some((x) => x && typeof x === "object" && "error" in x);
  // A job that errored is reported as an error, never as a healthy run.
  return NextResponse.json({ ok: !failed, stats, syncs, scheduled, waits, architect, agentSchedules, agents, after }, { status: failed ? 500 : 200 });
}
export const GET = handle;
export const POST = handle;
