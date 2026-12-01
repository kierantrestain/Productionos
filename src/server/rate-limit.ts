/**
 * Durable fixed-window rate limiting shared by every app instance (stored in Postgres, so serverless
 * replicas can't be used to multiply attempts). Keys are hashed so no raw emails/IPs are stored.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { sha256 } from "./auth/password";
import { AppError } from "./errors";

export async function hit(bucket: string, subject: string, limit: number, windowSec: number): Promise<{ ok: boolean; remaining: number }> {
  const key = `${bucket}:${sha256(subject.toLowerCase()).slice(0, 32)}`;
  const rows = await db.execute(sql`
    insert into rate_limits (key, window_start, count)
    values (${key}, to_timestamp(floor(extract(epoch from now()) / ${windowSec}) * ${windowSec}), 1)
    on conflict (key, window_start) do update set count = rate_limits.count + 1
    returning count`) as unknown as { count: number }[];
  const n = Number(rows[0]?.count ?? 1);
  // Opportunistic cleanup of old windows.
  if (Math.random() < 0.02) await db.execute(sql`delete from rate_limits where window_start < now() - interval '2 days'`);
  return { ok: n <= limit, remaining: Math.max(0, limit - n) };
}

export async function enforce(bucket: string, subject: string, limit: number, windowSec: number, message = "Too many attempts. Please wait a few minutes and try again.") {
  const r = await hit(bucket, subject, limit, windowSec);
  if (!r.ok) throw new AppError("rate_limited", message);
}

/** Current count in the active window without incrementing (used to gate on prior failures only). */
export async function peek(bucket: string, subject: string, windowSec: number): Promise<number> {
  const key = `${bucket}:${sha256(subject.toLowerCase()).slice(0, 32)}`;
  const rows = await db.execute(sql`select count from rate_limits where key = ${key} and window_start = to_timestamp(floor(extract(epoch from now()) / ${windowSec}) * ${windowSec})`) as unknown as { count: number }[];
  return Number(rows[0]?.count ?? 0);
}
