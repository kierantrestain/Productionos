/**
 * Organisation-supplied API keys (optional, metered, billed by the provider to the organisation).
 * Owners can paste a key on the AI Connections screen; it's verified with a spend-free request first,
 * encrypted at rest, and only ever used when the owner has also allowed pay-per-use AI. Operators can turn
 * this off with DISABLE_ORG_API_KEYS=true. Keys are never returned to the browser (only the last 4 chars).
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { organisations } from "@/db/schema";
import type { Ctx } from "../auth/context";
import { audit } from "../audit";
import { decryptSecret, encryptSecret, secretsConfigured } from "../crypto";
import { AppError } from "../errors";
import type { ProviderId } from "./types";

export type KeyProvider = "anthropic_api" | "openai_api" | "gemini_api" | "xai_api";
export const KEY_PROVIDERS: KeyProvider[] = ["anthropic_api", "openai_api", "gemini_api", "xai_api"];
type Stored = { cipher: string; last4: string; addedBy: string; at: string };

export const orgKeysAllowed = () => process.env.DISABLE_ORG_API_KEYS !== "true" && secretsConfigured();

async function settings(orgId: string) {
  const [o] = await db.select({ s: organisations.settings }).from(organisations).where(eq(organisations.id, orgId)).limit(1);
  return (o?.s ?? {}) as Record<string, unknown> & { ai?: Record<string, unknown> & { keys?: Partial<Record<KeyProvider, Stored>> } };
}

/** The decrypted key for a provider, or null (never logged, never sent to the client). */
export async function orgApiKey(orgId: string, provider: ProviderId): Promise<string | null> {
  if (!orgKeysAllowed() || !KEY_PROVIDERS.includes(provider as KeyProvider)) return null;
  const k = (await settings(orgId)).ai?.keys?.[provider as KeyProvider];
  if (!k) return null;
  try { return decryptSecret(k.cipher); } catch { return null; }
}

/** Which providers have an organisation key (last 4 characters only). */
export async function orgKeySummary(orgId: string) {
  const keys = (await settings(orgId)).ai?.keys ?? {};
  return Object.fromEntries(Object.entries(keys).map(([p, k]) => [p, { last4: k!.last4, at: k!.at }])) as Partial<Record<KeyProvider, { last4: string; at: string }>>;
}

/** Spend-free check: list models (no tokens are generated or billed). */
export async function verifyKeyWithoutSpend(provider: KeyProvider, key: string): Promise<{ ok: boolean; message: string }> {
  const req: Record<KeyProvider, [string, Record<string, string>]> = {
    anthropic_api: ["https://api.anthropic.com/v1/models?limit=1", { "x-api-key": key, "anthropic-version": "2023-06-01" }],
    openai_api: ["https://api.openai.com/v1/models", { authorization: `Bearer ${key}` }],
    gemini_api: [`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(key)}`, {}],
    xai_api: ["https://api.x.ai/v1/models", { authorization: `Bearer ${key}` }],
  };
  const [url, headers] = req[provider];
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    if (r.ok) return { ok: true, message: "Key accepted (checked by listing models — nothing was billed)." };
    if (r.status === 401 || r.status === 403) return { ok: false, message: "The provider rejected this key." };
    return { ok: false, message: `The provider answered ${r.status}. Try again later.` };
  } catch { return { ok: false, message: "Couldn't reach the provider to check the key." }; }
}

export async function setOrgApiKey(ctx: Ctx, provider: KeyProvider, key: string) {
  if (ctx.platformRole !== "owner") throw new AppError("forbidden", "Only owners can add AI keys.");
  if (ctx.via && ctx.via !== "session") throw new AppError("forbidden", "Keys can only be added from a signed-in session.");
  if (!orgKeysAllowed()) throw new AppError("blocked", secretsConfigured() ? "Your administrator has turned off organisation AI keys." : "Secure credential storage isn't set up on this installation yet (an administrator needs to set SECRET_ENCRYPTION_KEY).");
  if (!KEY_PROVIDERS.includes(provider)) throw new AppError("validation", "Unknown provider.");
  const k = key.trim();
  if (k.length < 20 || k.length > 300 || /\s/.test(k)) throw new AppError("validation", "That doesn't look like an API key.");
  const check = await verifyKeyWithoutSpend(provider, k);
  if (!check.ok) throw new AppError("validation", check.message);
  const s = await settings(ctx.orgId);
  const ai = { ...(s.ai ?? {}), keys: { ...(s.ai?.keys ?? {}), [provider]: { cipher: encryptSecret(k), last4: k.slice(-4), addedBy: ctx.userId, at: new Date().toISOString() } } };
  await db.update(organisations).set({ settings: { ...s, ai } as never }).where(eq(organisations.id, ctx.orgId));
  await audit(db, ctx, "add_ai_key", "organisations", ctx.orgId, { meta: { provider, last4: k.slice(-4) } });
  return check;
}

export async function removeOrgApiKey(ctx: Ctx, provider: KeyProvider) {
  if (ctx.platformRole !== "owner") throw new AppError("forbidden", "Only owners can remove AI keys.");
  const s = await settings(ctx.orgId);
  const keys = { ...(s.ai?.keys ?? {}) }; delete keys[provider];
  await db.update(organisations).set({ settings: { ...s, ai: { ...(s.ai ?? {}), keys } } as never }).where(eq(organisations.id, ctx.orgId));
  await audit(db, ctx, "remove_ai_key", "organisations", ctx.orgId, { meta: { provider } });
}
