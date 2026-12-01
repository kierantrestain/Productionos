/**
 * Every background job in one pass — used by /api/jobs/run (Vercel Cron / external scheduler) and by
 * `pnpm jobs:run` (self-hosted worker). Each job is isolated: one failing never hides the others, and
 * any failure makes the whole run report `ok: false`.
 */
import { drainOutbox } from "./workflows/engine";

const safe = <T>(p: Promise<T>) => p.catch((e) => ({ error: String(e) }));

export async function runAllJobs(opts: { budgetMs?: number } = {}) {
  const stats = await drainOutbox({ budgetMs: opts.budgetMs ?? 40_000 });
  const { runDueSyncs } = await import("./platform/sync");
  const syncs = await safe(runDueSyncs());
  const A = await import("./platform/automations");
  const scheduled = await safe(A.runScheduledAutomations());
  const waits = await safe(A.runDueWaits());
  const W = await import("./agents/workforce");
  const agentSchedules = await safe(W.enqueueScheduledAgentTasks());
  const agents = await safe(W.runAgentTasks({ limit: 3 }));
  const { runDueReports } = await import("./platform/reports");
  const reports = await safe(runDueReports());
  const { purgeUnclaimedUploads } = await import("./platform/forms");
  const uploads = await safe(purgeUnclaimedUploads());
  const { recoverStaleRuns } = await import("./apps/architect");
  const architect = await safe(recoverStaleRuns());
  const after = await drainOutbox({ budgetMs: 8_000 });
  const failed = [syncs, scheduled, waits, architect, agentSchedules, agents, reports, uploads].some((x) => x && typeof x === "object" && "error" in x);
  return { ok: !failed, stats, syncs, scheduled, waits, architect, agentSchedules, agents, reports, uploads, after };
}
