/**
 * Grant or revoke installation-operator (platform administrator) rights. Run on the server only:
 *   pnpm admin:grant someone@example.com          # grant
 *   pnpm admin:grant someone@example.com --revoke # revoke
 * Platform administrators see installation health; they never get access to tenant records.
 */
import "dotenv/config";
import { eq } from "drizzle-orm";
import { closeDb, db } from "../src/db";
import { users } from "../src/db/schema";

async function main() {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  if (!email.includes("@")) throw new Error("Usage: pnpm admin:grant <email> [--revoke]");
  const revoke = process.argv.includes("--revoke");
  const [u] = await db.update(users).set({ isPlatformAdmin: !revoke }).where(eq(users.email, email)).returning({ id: users.id });
  if (!u) throw new Error(`No account with email ${email}`);
  console.log(`${revoke ? "Revoked" : "Granted"} platform administrator rights for ${email}.`);
}
main().then(closeDb).catch(async (e) => { console.error(e.message ?? e); await closeDb(); process.exit(1); });
