import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agentTasks } from "@/db/schema";
import { requirePageContext } from "@/server/auth/request";
import { orgAiSettings, providerStatuses, usageSummary } from "@/server/ai/router";
import { orgKeySummary, orgKeysAllowed } from "@/server/ai/org-keys";
import { secretsConfigured } from "@/server/crypto";
import { listTokens, TOKEN_SCOPES } from "@/server/auth/tokens";
import { chatgptConnection, chatgptConfigured } from "@/server/integrations/chatgpt";
import { appUrl } from "@/server/mail";
import { AiConnections } from "@/components/hub/ai-connections";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI Connections" };

export default async function AiConnectionsPage() {
  const ctx = await requirePageContext();
  const owner = ctx.platformRole === "owner";
  const [statuses, settings, usage, tokens, conn, refresh, keys, waiting] = await Promise.all([
    providerStatuses(ctx), orgAiSettings(ctx.orgId), owner ? usageSummary(ctx) : Promise.resolve([]),
    listTokens(ctx, "mcp"), chatgptConfigured() ? chatgptConnection(ctx) : Promise.resolve(null), listTokens(ctx, "mcp_refresh"),
    orgKeySummary(ctx.orgId), db.$count(agentTasks, and(eq(agentTasks.orgId, ctx.orgId), inArray(agentTasks.status, ["paused", "queued"]))),
  ]);
  const oauthClients = refresh.filter((t) => !t.expired).map((t) => ({ id: t.id, name: t.name, maxRole: t.maxRole, scopes: t.scopes, mine: t.mine, lastUsedAt: t.lastUsedAt }));
  const reason = orgKeysAllowed() ? null : !secretsConfigured() ? "Adding keys needs secure credential storage, which your administrator hasn't set up yet." : "Your administrator has turned off organisation keys.";
  return <AiConnections owner={owner} statuses={statuses} settings={settings} usage={usage} mcpUrl={`${appUrl()}/api/mcp`} origin={appUrl()}
    chatgpt={{ configured: chatgptConfigured(), account: conn?.accountLabel ?? null, connected: !!conn }}
    orgKeys={keys} orgKeysAllowed={orgKeysAllowed()} orgKeysReason={reason} oauthClients={oauthClients} mcpTokens={tokens} mcpScopes={[...TOKEN_SCOPES.mcp]} waitingTasks={waiting} />;
}
