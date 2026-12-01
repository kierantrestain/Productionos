import "dotenv/config";
import { closeDb } from "../src/db";
import { runAllJobs } from "../src/server/jobs";
/** Self-hosted / local worker: run every background job once (or every 30 s with --watch). Exits 1 if a job failed. */
async function main() {
  let failed = false;
  do {
    const r = await runAllJobs();
    console.log(new Date().toISOString(), JSON.stringify(r));
    failed = !r.ok;
    if (process.argv.includes("--watch")) await new Promise((res) => setTimeout(res, 30_000));
  } while (process.argv.includes("--watch"));
  if (failed) process.exitCode = 1;
}
main().then(closeDb).catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
