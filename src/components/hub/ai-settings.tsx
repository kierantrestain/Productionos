"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveAiSettingsAction, testAiProviderAction, createMcpTokenAction, revokeOAuthClientAction } from "@/app/ai-actions";
import { ApiTokensView } from "@/components/platform/api-tokens";
import type { ProviderStatus } from "@/server/ai/types";
import type { OrgAiSettings } from "@/server/ai/router";

type Usage = { provider: string; purpose: string; status: string; calls: number; input: number; output: number }[];
const KIND: Record<string, string> = { subscription: "Your plan", private: "Private", metered_api: "Pay per use", external_agent: "Via MCP" };

export function AiSettingsView({ owner, creator, statuses, settings, usage, mcpTokens, mcpScopes, chatgpt, mcpUrl, oauthClients }: {
  owner: boolean; creator: boolean; statuses: ProviderStatus[]; settings: OrgAiSettings; usage: Usage;
  mcpTokens: Parameters<typeof ApiTokensView>[0]["tokens"]; mcpScopes: string[]; chatgpt: { configured: boolean; account: string | null; connected: boolean }; mcpUrl: string;
  oauthClients: { id: string; name: string; maxRole: string; scopes: string[]; mine: boolean }[];
}) {
  const router = useRouter();
  const [s, setS] = useState<OrgAiSettings>(settings);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState("");
  const available = statuses.filter((p) => p.available);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="st-card" aria-label="AI providers">
        <h2>AI providers</h2>
        <p className="st-desc">Bang On OS uses your own subscription or a model you host first. Pay-per-use API keys are optional, off by default, and never used unless an owner turns them on. {available.length ? `Available to you now: ${available.map((p) => p.label).join(", ")}.` : "No provider is available to you yet."}</p>
        <table className="st-table" style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
          <thead><tr style={{ textAlign: "left", color: "var(--color-text-secondary)" }}><th>Provider</th><th>Type</th><th>Status</th><th>Can</th><th /></tr></thead>
          <tbody>{statuses.map((p) => (
            <tr key={p.id} style={{ borderTop: "1px solid var(--color-border)", verticalAlign: "top" }}>
              <td style={{ padding: "8px 8px 8px 0" }}><strong>{p.label}</strong><div style={{ color: "var(--color-text-secondary)", fontSize: 12, maxWidth: 360 }}>{p.policy}</div></td>
              <td><span className="chip">{KIND[p.kind]}</span></td>
              <td>{p.available ? <span className="chip green">Available</span> : <span style={{ fontSize: 12 }}>{p.reason}</span>}{msg[p.id] && <div role="status" style={{ fontSize: 12, marginTop: 4 }}>{msg[p.id]}</div>}</td>
              <td style={{ fontSize: 12 }}>{[p.capabilities.tools && "tools", p.capabilities.json && "structured", p.capabilities.vision && "images", p.capabilities.pdf && "PDFs", p.capabilities.webSearch && "web search"].filter(Boolean).join(", ")}</td>
              <td>{p.available && p.kind !== "external_agent" && <button className="p-tbtn" onClick={async () => { setMsg((m) => ({ ...m, [p.id]: "Testing…" })); const r = await testAiProviderAction(p.id); setMsg((m) => ({ ...m, [p.id]: r.ok ? r.data.message : r.error })); }}>Test</button>}</td>
            </tr>))}</tbody>
        </table>
        <p style={{ fontSize: 13, marginTop: 10 }}>
          {chatgpt.connected ? <>Your ChatGPT plan is connected{chatgpt.account ? ` (${chatgpt.account})` : ""}. Manage it under <a href="/workspace/settings?tab=apps">Connected apps</a>.</>
            : chatgpt.configured ? <>Connect your ChatGPT plan under <a href="/workspace/settings?tab=apps">Connected apps</a> to use it here.</>
            : <>Sign in with ChatGPT needs OpenAI to approve this installation (client registration). Until then it stays off — nothing pretends to use your plan.</>}
        </p>
      </section>

      {owner && (
        <section className="st-card" aria-label="AI policy">
          <h2>Organisation AI policy</h2>
          <p className="st-desc">Applies to everyone in this organisation, including automations and agents.</p>
          <label className="check" style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={!s.disabled} onChange={(e) => setS({ ...s, disabled: !e.target.checked })} />AI features are on</label>
          <label className="check" style={{ display: "flex", gap: 8, marginTop: 6 }}><input type="checkbox" checked={!!s.allowMetered} onChange={(e) => setS({ ...s, allowMetered: e.target.checked })} />Allow pay-per-use API keys configured on this installation (billed by the provider). Calls only fall back to them when this is on.</label>
          <label style={{ display: "block", marginTop: 10, fontSize: 13 }}>Monthly budget (successful AI calls, blank for no limit)
            <input className="ui-input" type="number" min={0} value={s.monthlyCallLimit ?? ""} onChange={(e) => setS({ ...s, monthlyCallLimit: e.target.value === "" ? null : Number(e.target.value) })} style={{ display: "block", maxWidth: 200, marginTop: 4 }} />
          </label>
          <div style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "center" }}>
            <button className="p-tbtn on-blue" onClick={async () => { const r = await saveAiSettingsAction(s); setSaved(r.ok ? "Saved." : r.error); router.refresh(); }}>Save policy</button>
            {saved && <span role="status" style={{ fontSize: 13 }}>{saved}</span>}
          </div>
          <h3 style={{ marginTop: 18, fontSize: 14 }}>Usage this month</h3>
          {usage.length ? <table style={{ width: "100%", fontSize: 13 }}><thead><tr style={{ textAlign: "left", color: "var(--color-text-secondary)" }}><th>Provider</th><th>Purpose</th><th>Result</th><th>Calls</th><th>Tokens in / out</th></tr></thead>
            <tbody>{usage.map((u, i) => <tr key={i}><td>{u.provider}</td><td>{u.purpose}</td><td>{u.status}</td><td>{u.calls}</td><td>{u.input.toLocaleString()} / {u.output.toLocaleString()}</td></tr>)}</tbody></table>
            : <p style={{ fontSize: 13, color: "var(--color-text-secondary)" }}>No AI calls yet this month.</p>}
        </section>
      )}

      <section className="st-card" aria-label="External AI clients">
        <h2>External AI clients (MCP)</h2>
        <p className="st-desc">Connect Claude, ChatGPT, Gemini, Cursor or any MCP-capable client to this organisation. The client does the reasoning under your own plan; it acts as you, capped by the role and scopes you choose. Deletions and schema changes are filed for approval here.</p>
        <p style={{ fontSize: 13 }}>Server URL: <code>{mcpUrl}</code>. Clients that support OAuth (e.g. custom connectors) sign in through a consent screen; others use a token from below.</p>
        <ApiTokensView kind="mcp" title="MCP tokens" tokens={mcpTokens} scopes={mcpScopes} create={createMcpTokenAction}
          intro={<>Tokens for MCP clients that use a bearer header. Each acts as you, never above the role ceiling, and expires.</>} />
        <h3 style={{ marginTop: 16, fontSize: 14 }}>Clients connected with OAuth</h3>
        {oauthClients.length ? <ul style={{ listStyle: "none", padding: 0 }}>{oauthClients.map((c) => (
          <li key={c.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "6px 0", borderTop: "1px solid var(--color-border)", fontSize: 13 }}>
            <span style={{ flex: 1 }}>{c.name.replace(/^OAuth: /, "")} · at most {c.maxRole} · {c.scopes.join(", ")}{!c.mine && " · another member"}</span>
            <button className="p-tbtn" onClick={async () => { const r = await revokeOAuthClientAction(c.id); if (!r.ok) setSaved(r.error); router.refresh(); }}>Disconnect</button>
          </li>))}</ul> : <p style={{ fontSize: 13, color: "var(--color-text-secondary)" }}>None yet.</p>}
      </section>
    </div>
  );
}
