"use client";
/**
 * AI Connections — one screen for every AI provider, in plain language.
 * Three lanes are never mixed up: using Bang On OS inside a provider's own app (external client, MCP),
 * letting Bang On OS call a provider directly (subscription where officially offered, else an optional
 * pay-per-use key), and a private model you host.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowDown, ArrowUp, Bot, Check, ChevronDown, Copy, KeyRound, Plug, Server, ShieldCheck } from "lucide-react";
import { removeOrgKeyAction, revokeOAuthClientAction, saveAiSettingsAction, setOrgKeyAction, testAiProviderAction, createMcpTokenAction } from "@/app/ai-actions";
import { disconnectChatgptAction } from "@/app/connect-actions";
import { ApiTokensView } from "@/components/platform/api-tokens";
import { confirmDialog } from "@/components/ui/dialogs";
import type { ProviderId, ProviderStatus } from "@/server/ai/types";
import type { OrgAiSettings } from "@/server/ai/router";

type Usage = { provider: string; purpose: string; status: string; calls: number; input: number; output: number }[];
type Client = { id: string; name: string; maxRole: string; scopes: string[]; mine: boolean; lastUsedAt: string | null };
export type AiConnectionsProps = {
  owner: boolean; statuses: ProviderStatus[]; settings: OrgAiSettings; usage: Usage; mcpUrl: string; origin: string;
  chatgpt: { configured: boolean; account: string | null; connected: boolean };
  orgKeys: Partial<Record<string, { last4: string; at: string }>>; orgKeysAllowed: boolean; orgKeysReason: string | null;
  oauthClients: Client[]; mcpTokens: Parameters<typeof ApiTokensView>[0]["tokens"]; mcpScopes: string[]; waitingTasks: number;
};

const NAMES: Record<string, string> = { chatgpt: "ChatGPT plan", private: "Private model", anthropic_api: "Claude API", openai_api: "OpenAI API", gemini_api: "Gemini API", xai_api: "Grok API" };
const capList = (p: ProviderStatus) => [p.capabilities.tools && "tools", p.capabilities.json && "structured output", p.capabilities.vision && "images", p.capabilities.pdf && "PDFs", p.capabilities.webSearch && "web search"].filter(Boolean).join(" · ");

function Copyable({ label, value, multiline }: { label: string; value: string; multiline?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="ac-copy">
      <span className="ac-copy-l">{label}</span>
      {multiline ? <pre>{value}</pre> : <code>{value}</code>}
      <button type="button" className="p-tbtn" aria-label={`Copy ${label}`} onClick={() => { navigator.clipboard?.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? <Check size={13} /> : <Copy size={13} />}{done ? "Copied" : "Copy"}</button>
    </div>
  );
}

function Chip({ s }: { s: ProviderStatus | undefined }) {
  if (!s) return null;
  if (s.available) return <span className="chip green">Ready</span>;
  if (/allowed pay-per-use/.test(s.reason ?? "")) return <span className="chip yellow">Connected · turned off</span>;
  if (/No API key|isn't set|No private model/.test(s.reason ?? "")) return <span className="chip gray">Not set up</span>;
  return <span className="chip gray">Unavailable</span>;
}

function KeyLane({ provider, status, owner, orgKey, allowed, allowedReason, getKeyUrl, onMsg }: { provider: ProviderId; status?: ProviderStatus; owner: boolean; orgKey?: { last4: string; at: string }; allowed: boolean; allowedReason: string | null; getKeyUrl: string; onMsg: (m: string) => void }) {
  const router = useRouter(); const [k, setK] = useState(""); const [busy, setBusy] = useState(false); const [open, setOpen] = useState(false);
  return (
    <div className="ac-lane">
      <div className="ac-lane-h"><KeyRound size={14} /><strong>Let Bang On OS call {NAMES[provider]}</strong><span className="ac-tag">Direct · pay per use</span><Chip s={status} /></div>
      <p className="ac-note">Optional. Billed by the provider to your organisation. Off unless an owner allows pay-per-use below; never used as a silent fallback.</p>
      {orgKey ? (
        <div className="ac-row">Key ending <code>…{orgKey.last4}</code> added {new Date(orgKey.at).toLocaleDateString("en-GB")}
          {status?.available && <button type="button" className="p-tbtn" onClick={async () => { onMsg("Testing (sends one tiny request)…"); const r = await testAiProviderAction(provider); onMsg(r.ok ? r.data.message : r.error); }}>Test</button>}
          {owner && <button type="button" className="p-tbtn" onClick={async () => { if (!(await confirmDialog(`Remove the ${NAMES[provider]} key?`, { danger: true, confirmLabel: "Remove" }))) return; const r = await removeOrgKeyAction(provider); onMsg(r.ok ? "Key removed." : r.error); router.refresh(); }}>Disconnect</button>}
        </div>
      ) : status?.available ? (
        <div className="ac-row">Using the key your administrator set up.<button type="button" className="p-tbtn" onClick={async () => { onMsg("Testing (sends one tiny request)…"); const r = await testAiProviderAction(provider); onMsg(r.ok ? r.data.message : r.error); }}>Test</button></div>
      ) : owner ? (
        allowed ? (open ? (
          <form className="ac-row" onSubmit={async (e) => { e.preventDefault(); setBusy(true); const r = await setOrgKeyAction(provider, k); setBusy(false); onMsg(r.ok ? r.data.message : r.error); if (r.ok) { setK(""); setOpen(false); router.refresh(); } }}>
            <input className="ui-input" type="password" autoComplete="off" aria-label={`${NAMES[provider]} key`} placeholder="Paste your API key" value={k} onChange={(e) => setK(e.target.value)} style={{ flex: 1 }} />
            <button type="submit" className="p-tbtn on-blue" disabled={busy || k.length < 20}>{busy ? "Checking…" : "Connect and check"}</button>
          </form>) : <div className="ac-row"><button type="button" className="p-tbtn" onClick={() => setOpen(true)}><KeyRound size={13} />Add a key</button><a className="ac-link" href={getKeyUrl} target="_blank" rel="noreferrer">Get a key</a><span className="ac-note">Checking a key lists models only — nothing is billed.</span></div>)
          : <p className="ac-note">{allowedReason}</p>
      ) : <p className="ac-note">An owner can add a key.</p>}
    </div>
  );
}

function ExternalLane({ title, steps, snippets, note }: { title: string; steps: React.ReactNode[]; snippets?: { label: string; value: string; multiline?: boolean }[]; note?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ac-lane">
      <button type="button" className="ac-lane-h ac-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Plug size={14} /><strong>{title}</strong><span className="ac-tag">External client</span><ChevronDown size={14} style={{ marginLeft: "auto", transform: open ? "rotate(180deg)" : undefined }} /></button>
      <p className="ac-note">{note ?? "The AI works under your plan, in its own app, acting as you with your permissions. It can't run Bang On OS automations in the background."}</p>
      {open && <>
        <ol className="ac-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        {snippets?.map((s) => <Copyable key={s.label} {...s} />)}
        <p className="ac-note">Then try: “List my bases”, or “Which leads have no next step?”. Changes it suggests wait for your approval here.</p>
      </>}
    </div>
  );
}

export function AiConnections(p: AiConnectionsProps) {
  const router = useRouter();
  const st = (id: string) => p.statuses.find((x) => x.id === id);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const say = (k: string) => (m: string) => setMsg((x) => ({ ...x, [k]: m }));
  const [s, setS] = useState<OrgAiSettings>(p.settings); const [saved, setSaved] = useState("");
  const order: ProviderId[] = (s.order?.length ? s.order : ["chatgpt", "private", "anthropic_api", "openai_api", "gemini_api", "xai_api"]) as ProviderId[];
  const background = order.map(st).find((x) => x?.available && x.capabilities.background);
  const [serverCheck, setServerCheck] = useState("");
  const host = p.origin.replace(/^https?:\/\//, "");

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="st-card ac-hero" aria-label="AI status">
        <h2><Bot size={18} /> AI Connections</h2>
        <p className="st-desc">Bang On OS uses your own plan or your own model first. Pay-per-use keys are optional and off unless an owner turns them on.</p>
        <div className={`ac-bg ${background ? "ok" : ""}`} role="status">
          <strong>Background AI:</strong> {background ? <>{NAMES[background.id] ?? background.label} runs AI fields, automations and agents.</> : <>None connected — AI fields, automations and agent tasks wait. {p.waitingTasks ? `${p.waitingTasks} agent task${p.waitingTasks === 1 ? " is" : "s are"} waiting; you can work on them from Claude or ChatGPT (below).` : "Connect a provider below, or work on tasks from your own AI app."}</>}
        </div>
      </section>

      <div className="ac-grid">
        <section className="st-card ac-card" aria-label="OpenAI">
          <header><h3>OpenAI · ChatGPT</h3><Chip s={st("chatgpt")} /></header>
          <div className="ac-lane">
            <div className="ac-lane-h"><ShieldCheck size={14} /><strong>Use your ChatGPT plan here</strong><span className="ac-tag">Direct · your subscription</span></div>
            {p.chatgpt.connected ? <div className="ac-row">Connected{p.chatgpt.account ? ` as ${p.chatgpt.account}` : ""}.
              <button type="button" className="p-tbtn" onClick={async () => { say("chatgpt")("Testing…"); const r = await testAiProviderAction("chatgpt"); say("chatgpt")(r.ok ? r.data.message : r.error); }}>Test</button>
              <a className="p-tbtn" href="https://chatgpt.com/#settings" target="_blank" rel="noreferrer">Manage usage</a>
              <button type="button" className="p-tbtn" onClick={async () => { if (!(await confirmDialog("Disconnect your ChatGPT plan? This removes the connection and its stored credentials.", { danger: true, confirmLabel: "Disconnect" }))) return; await disconnectChatgptAction(); router.refresh(); }}>Disconnect</button></div>
              : p.chatgpt.configured ? <div className="ac-row"><a className="p-tbtn on-blue" href="/api/connect/chatgpt/start">Continue with ChatGPT</a><span className="ac-note">Uses your plan&apos;s allowance within the limit you set in ChatGPT.</span></div>
              : <p className="ac-note">Available when OpenAI approves this installation for Sign in with ChatGPT. Nothing pretends to use your plan until then.</p>}
            {msg.chatgpt && <p role="status" className="ac-msg">{msg.chatgpt}</p>}
          </div>
          <KeyLane provider="openai_api" status={st("openai_api")} owner={p.owner} orgKey={p.orgKeys.openai_api} allowed={p.orgKeysAllowed} allowedReason={p.orgKeysReason} getKeyUrl="https://platform.openai.com/api-keys" onMsg={say("openai_api")} />
          {msg.openai_api && <p role="status" className="ac-msg">{msg.openai_api}</p>}
          <ExternalLane title="Use Bang On OS inside ChatGPT" steps={["In ChatGPT open Settings → Apps & Connectors → Advanced, and turn on Developer mode (where your plan allows it).", "Create a connector named “Bang On OS” with the server URL below and OAuth authentication.", "Sign in to Bang On OS when asked and choose what it may do."]}
            snippets={[{ label: "Server URL", value: p.mcpUrl }]} />
          <p className="ac-caps">Can: {capList(st("chatgpt")!)}</p>
        </section>

        <section className="st-card ac-card" aria-label="Claude">
          <header><h3>Anthropic · Claude</h3><Chip s={st("anthropic_api")} /></header>
          <ExternalLane title="Use Bang On OS inside Claude" note="Anthropic doesn't let other apps use Claude Pro/Max plans — so Claude works with your Bang On OS data from its own apps, under your plan."
            steps={[<>Claude.ai or Claude Desktop: Settings → Connectors → <strong>Add custom connector</strong>, name it “Bang On OS” and paste the server URL.</>, "Choose Connect and sign in to Bang On OS on the consent screen.", <>Claude Code: run the command below, then <code>/mcp</code> to sign in.</>]}
            snippets={[{ label: "Server URL", value: p.mcpUrl }, { label: "Claude Code", value: `claude mcp add --transport http bang-on-os ${p.mcpUrl}` }]} />
          <KeyLane provider="anthropic_api" status={st("anthropic_api")} owner={p.owner} orgKey={p.orgKeys.anthropic_api} allowed={p.orgKeysAllowed} allowedReason={p.orgKeysReason} getKeyUrl="https://console.anthropic.com/settings/keys" onMsg={say("anthropic_api")} />
          {msg.anthropic_api && <p role="status" className="ac-msg">{msg.anthropic_api}</p>}
          <p className="ac-caps">Direct API can: {capList(st("anthropic_api")!)}</p>
        </section>

        <section className="st-card ac-card" aria-label="Gemini">
          <header><h3>Google · Gemini</h3><Chip s={st("gemini_api")} /></header>
          <ExternalLane title="Use Bang On OS inside Gemini CLI" note="Google doesn't let other apps use consumer Gemini plans; MCP-capable Gemini clients can use Bang On OS under your plan."
            steps={[<>Add the server to <code>~/.gemini/settings.json</code> (below).</>, "Start Gemini CLI; it opens a browser to sign in to Bang On OS."]}
            snippets={[{ label: "settings.json", value: JSON.stringify({ mcpServers: { "bang-on-os": { httpUrl: p.mcpUrl } } }, null, 2), multiline: true }]} />
          <KeyLane provider="gemini_api" status={st("gemini_api")} owner={p.owner} orgKey={p.orgKeys.gemini_api} allowed={p.orgKeysAllowed} allowedReason={p.orgKeysReason} getKeyUrl="https://aistudio.google.com/apikey" onMsg={say("gemini_api")} />
          {msg.gemini_api && <p role="status" className="ac-msg">{msg.gemini_api}</p>}
        </section>

        <section className="st-card ac-card" aria-label="Grok">
          <header><h3>xAI · Grok</h3><Chip s={st("xai_api")} /></header>
          <ExternalLane title="Use Bang On OS from a Grok client" note="xAI offers plan sign-in only inside specific partner tools. If your Grok client supports remote MCP, add the server URL."
            steps={["Add a remote MCP server with the URL below.", "Sign in to Bang On OS when asked."]} snippets={[{ label: "Server URL", value: p.mcpUrl }]} />
          <KeyLane provider="xai_api" status={st("xai_api")} owner={p.owner} orgKey={p.orgKeys.xai_api} allowed={p.orgKeysAllowed} allowedReason={p.orgKeysReason} getKeyUrl="https://console.x.ai" onMsg={say("xai_api")} />
          {msg.xai_api && <p role="status" className="ac-msg">{msg.xai_api}</p>}
        </section>

        <section className="st-card ac-card" aria-label="Private model">
          <header><h3><Server size={15} /> Private model</h3><Chip s={st("private")} /></header>
          <p className="ac-note">Runs on a model server you host (Ollama, vLLM, LM Studio…). Nothing leaves your network.</p>
          {st("private")?.available ? <div className="ac-row"><button type="button" className="p-tbtn" onClick={async () => { say("private")("Testing…"); const r = await testAiProviderAction("private"); say("private")(r.ok ? r.data.message : r.error); }}>Test</button></div>
            : <details className="ac-admin"><summary>For administrators</summary><p className="ac-note">Set <code>LOCAL_AI_BASE_URL</code> (any OpenAI-compatible endpoint) and <code>LOCAL_AI_MODEL</code>; self-hosted installs can enable the bundled model in the installer.</p></details>}
          {msg.private && <p role="status" className="ac-msg">{msg.private}</p>}
        </section>

        <section className="st-card ac-card" aria-label="Other AI clients">
          <header><h3>Cursor and other clients</h3></header>
          <ExternalLane title="Connect any MCP client" steps={["Add a remote MCP server with this URL; clients that support OAuth sign in on a consent screen.", "Clients that only take a header use a token from below."]}
            snippets={[{ label: "Cursor (~/.cursor/mcp.json)", value: JSON.stringify({ mcpServers: { "bang-on-os": { url: p.mcpUrl } } }, null, 2), multiline: true }]} />
          <div className="ac-row"><button type="button" className="p-tbtn" onClick={async () => {
            setServerCheck("Checking…");
            const meta = await fetch("/.well-known/oauth-protected-resource").then((r) => r.ok).catch(() => false);
            const unauth = await fetch("/api/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.status === 401 && !!r.headers.get("www-authenticate")).catch(() => false);
            setServerCheck(meta && unauth ? `Bang On OS is reachable at ${host} and asks clients to sign in. (This checks Bang On OS, not your AI account.)` : "The server didn't answer as expected. Check the address and try again.");
          }}><Server size={13} />Check server</button>{serverCheck && <span role="status" className="ac-note">{serverCheck}</span>}</div>
        </section>
      </div>

      <section className="st-card" aria-label="Connected AI clients">
        <h2>Connected AI clients</h2>
        <p className="st-desc">Apps that signed in to Bang On OS. Each acts as the person who connected it, never above the role shown.</p>
        {p.oauthClients.length ? <ul className="ac-clients">{p.oauthClients.map((c) => (
          <li key={c.id}><span style={{ flex: 1 }}><strong>{c.name.replace(/^OAuth: /, "")}</strong> · at most {c.maxRole}{!c.mine && " · another member"}{c.lastUsedAt ? ` · last used ${new Date(c.lastUsedAt).toLocaleString("en-GB")}` : ""}</span>
            <button type="button" className="p-tbtn" onClick={async () => { if (!(await confirmDialog(`Disconnect ${c.name.replace(/^OAuth: /, "")}?`, { danger: true, confirmLabel: "Disconnect" }))) return; await revokeOAuthClientAction(c.id); router.refresh(); }}>Disconnect</button></li>))}</ul>
          : <p className="ac-note">None yet.</p>}
        <details className="ac-admin"><summary>Tokens for header-only clients</summary>
          <ApiTokensView kind="mcp" title="MCP tokens" tokens={p.mcpTokens} scopes={p.mcpScopes} create={createMcpTokenAction} intro={<>Use as <code>Authorization: Bearer mcp_…</code>. Each acts as you, capped by the role you choose, and expires.</>} />
        </details>
      </section>

      {p.owner && (
        <section className="st-card" aria-label="AI routing and policy">
          <h2>Routing and policy</h2>
          <p className="st-desc">Applies to everyone in the organisation, including automations and agents. Bang On OS tries connections in this order and skips any that can&apos;t do the job (for example, PDFs or web research).</p>
          <ol className="ac-order">{order.map((id, i) => (
            <li key={id}><span style={{ flex: 1 }}>{NAMES[id] ?? id}</span><Chip s={st(id)} />
              <button type="button" className="p-tbtn" aria-label={`Move ${NAMES[id]} up`} disabled={i === 0} onClick={() => { const o = [...order]; [o[i - 1], o[i]] = [o[i], o[i - 1]]; setS({ ...s, order: o }); }}><ArrowUp size={13} /></button>
              <button type="button" className="p-tbtn" aria-label={`Move ${NAMES[id]} down`} disabled={i === order.length - 1} onClick={() => { const o = [...order]; [o[i + 1], o[i]] = [o[i], o[i + 1]]; setS({ ...s, order: o }); }}><ArrowDown size={13} /></button></li>))}</ol>
          <label className="check" style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={!s.disabled} onChange={(e) => setS({ ...s, disabled: !e.target.checked })} />AI features are on</label>
          <label className="check" style={{ display: "flex", gap: 8, marginTop: 6 }}><input type="checkbox" checked={!!s.allowMetered} onChange={async (e) => { if (e.target.checked && !(await confirmDialog("Allow pay-per-use AI? Requests may use your providers' API billing. Your own plan or private model is always tried first.", { confirmLabel: "Allow" }))) return; setS({ ...s, allowMetered: e.target.checked }); }} />Allow pay-per-use API keys (billed by the provider)</label>
          <label style={{ display: "block", marginTop: 10, fontSize: 13 }}>Monthly limit (successful AI calls; blank for none)
            <input className="ui-input" type="number" min={0} value={s.monthlyCallLimit ?? ""} onChange={(e) => setS({ ...s, monthlyCallLimit: e.target.value === "" ? null : Number(e.target.value) })} style={{ display: "block", maxWidth: 200, marginTop: 4 }} />
          </label>
          <div style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "center" }}>
            <button type="button" className="p-tbtn on-blue" onClick={async () => { const r = await saveAiSettingsAction(s); setSaved(r.ok ? "Saved." : r.error); router.refresh(); }}>Save</button>
            {saved && <span role="status" style={{ fontSize: 13 }}>{saved}</span>}
          </div>
          <h3 style={{ marginTop: 18, fontSize: 14 }}>Usage this month</h3>
          {p.usage.length ? <table className="fd-table"><thead><tr><th>Connection</th><th>Used for</th><th>Result</th><th>Calls</th><th>Tokens in / out</th></tr></thead>
            <tbody>{p.usage.map((u, i) => <tr key={i}><td>{NAMES[u.provider] ?? u.provider}</td><td>{u.purpose}</td><td>{u.status}</td><td>{u.calls}</td><td>{u.input.toLocaleString()} / {u.output.toLocaleString()}</td></tr>)}</tbody></table>
            : <p className="ac-note">No AI calls yet this month.</p>}
        </section>
      )}
    </div>
  );
}
