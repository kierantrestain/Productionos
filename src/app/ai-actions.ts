"use server";
import { revalidatePath } from "next/cache";
import { requireContext } from "@/server/auth/request";
import { toResult } from "@/server/errors";
import type { OrgAiSettings } from "@/server/ai/router";
import type { ProviderId } from "@/server/ai/types";

export async function saveAiSettingsAction(s: OrgAiSettings) {
  return toResult(async () => { const { saveOrgAiSettings } = await import("@/server/ai/router"); const r = await saveOrgAiSettings(await requireContext(), { allowMetered: !!s.allowMetered, disabled: !!s.disabled, monthlyCallLimit: s.monthlyCallLimit ?? null, ...(s.order ? { order: s.order } : {}) }); revalidatePath("/workspace/ai"); return r; });
}
export async function testAiProviderAction(id: string) {
  return toResult(async () => { const { testProvider } = await import("@/server/ai/router"); return testProvider(await requireContext(), id as ProviderId); });
}
export async function createMcpTokenAction(name: string, scopes: string[], opts: { maxRole?: string; expiresInDays?: number | null } = {}) {
  return toResult(async () => { const { createToken } = await import("@/server/auth/tokens"); const r = await createToken(await requireContext(), { kind: "mcp", name, scopes, ...opts }); revalidatePath("/workspace/ai"); return r; });
}
export async function revokeOAuthClientAction(tokenId: string) {
  return toResult(async () => { const { revokeOAuthFamily } = await import("@/server/mcp/oauth"); await revokeOAuthFamily(await requireContext(), tokenId); revalidatePath("/workspace/ai"); });
}
export async function setOrgKeyAction(provider: string, key: string) {
  return toResult(async () => { const { setOrgApiKey } = await import("@/server/ai/org-keys"); const r = await setOrgApiKey(await requireContext(), provider as never, key); revalidatePath("/workspace/ai"); return r; });
}
export async function removeOrgKeyAction(provider: string) {
  return toResult(async () => { const { removeOrgApiKey } = await import("@/server/ai/org-keys"); await removeOrgApiKey(await requireContext(), provider as never); revalidatePath("/workspace/ai"); });
}
