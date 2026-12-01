/**
 * Installation signing key for links the server hands out (signed form links, linked-record choice refs).
 * FORM_SIGNING_SECRET overrides; otherwise a random key is generated once and kept in `system_secrets`,
 * so hosted and self-hosted installs work without extra configuration. Rotating it invalidates links.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { systemSecrets } from "@/db/schema";

let cached: Buffer | null = null;
export async function signingKey(): Promise<Buffer> {
  if (cached) return cached;
  const env = process.env.FORM_SIGNING_SECRET;
  if (env && env.length >= 32) return (cached = Buffer.from(env));
  await db.insert(systemSecrets).values({ name: "signing_key", value: randomBytes(32).toString("base64url") }).onConflictDoNothing();
  const [row] = await db.select().from(systemSecrets).where(eq(systemSecrets.name, "signing_key")).limit(1);
  return (cached = Buffer.from(row.value));
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
export async function mac(data: string, len = 32) {
  return createHmac("sha256", await signingKey()).update(data).digest("base64url").slice(0, len);
}
function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export async function verifyMac(data: string, sig: string, len = 32) { return same(await mac(data, len), sig); }

/** Signed, expiring JSON token: `<payload>.<mac>`. Purpose-bound so one kind can't be replayed as another. */
export async function signToken(purpose: string, payload: object) {
  const body = b64(JSON.stringify(payload));
  return `${body}.${await mac(`${purpose}|${body}`)}`;
}
export async function verifyToken<T extends { exp?: number }>(purpose: string, token: string | undefined | null): Promise<T | null> {
  if (!token || token.length > 4000) return null;
  const i = token.lastIndexOf(".");
  if (i < 1) return null;
  const body = token.slice(0, i), sig = token.slice(i + 1);
  if (!(await verifyMac(`${purpose}|${body}`, sig))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as T;
    if (p.exp && p.exp * 1000 < Date.now()) return null;
    return p;
  } catch { return null; }
}
