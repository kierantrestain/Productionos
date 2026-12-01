import "dotenv/config";
import postgres from "postgres";
/**
 * Development only: drop and recreate the public schema of DATABASE_URL, then run migrations.
 * Refuses unless NODE_ENV is not production AND the database name contains "dev", "test" or "local",
 * and requires --yes. It never touches the legacy_production schema of other databases.
 */
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  const name = new URL(url).pathname.slice(1);
  if (process.env.NODE_ENV === "production" || !/(dev|test|local)/i.test(name)) throw new Error(`Refusing to reset "${name}": only development/test databases (name containing dev, test or local) can be reset.`);
  if (!process.argv.includes("--yes")) throw new Error(`This deletes every table in "${name}". Re-run with --yes to confirm.`);
  const sql = postgres(url, { max: 1 });
  await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS drizzle CASCADE;");
  await sql.end();
  console.log(`Reset ${name}. Run \`pnpm db:migrate\` (and \`pnpm db:seed:demo\` for demo data).`);
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
