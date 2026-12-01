import { requirePageContext } from "@/server/auth/request";
import { orgAiSettings, providerStatuses, usageSummary } from "@/server/ai/router";
import { listTokens, TOKEN_SCOPES } from "@/server/auth/tokens";
import { chatgptConnection, chatgptConfigured } from "@/server/integrations/chatgpt";
import { appUrl } from "@/server/mail";
import { AiSettingsView } from "@/components/hub/ai-settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI & external clients" };

export default async function AiSettingsPage() {
  const ctx = await requirePageContext();
  const owner = ctx.platformRole === "owner", creator = owner || ctx.platformRole === "creator";
  const [statuses, settings, usage, tokens, conn, refresh] = await Promise.all([
    providerStatuses(ctx), orgAiSettings(ctx.orgId), owner ? usageSummary(ctx) : Promise.resolve([]),
    listTokens(ctx, "mcp"), chatgptConfigured() ? chatgptConnection(ctx) : Promise.resolve(null), listTokens(ctx, "mcp_refresh"),
  ]);
  const oauthClients = refresh.filter((t) => !t.expired).map((t) => ({ id: t.id, name: t.name, maxRole: t.maxRole, scopes: t.scopes, mine: t.mine }));
  return <AiSettingsView owner={owner} creator={creator} statuses={statuses} settings={settings} usage={usage} mcpTokens={tokens} mcpScopes={[...TOKEN_SCOPES.mcp]}
    chatgpt={{ configured: chatgptConfigured(), account: conn?.accountLabel ?? null, connected: !!conn }} mcpUrl={`${appUrl()}/api/mcp`} oauthClients={oauthClients} />;
}
