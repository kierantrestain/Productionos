"use client";
import { useState } from "react";
import { authorizeMcpClientAction } from "./actions";

const RANKS = ["reader", "commenter", "editor", "creator", "owner"];
export function ConsentForm({ query, scopes, bases, myRole }: { query: Record<string, string>; scopes: { id: string; label: string }[]; bases: { id: string; name: string }[]; myRole: string }) {
  const [sel, setSel] = useState(scopes.map((s) => s.id));
  const [role, setRole] = useState(scopes.some((s) => s.id.endsWith(":write") || s.id === "workflows:run") ? "editor" : "reader");
  const [only, setOnly] = useState<string[]>([]);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const roles = RANKS.slice(0, RANKS.indexOf(myRole) + 1);
  return (
    <div className="stack" style={{ gap: 14 }}>
      <fieldset style={{ border: 0, padding: 0 }}><legend style={{ fontWeight: 600, marginBottom: 6 }}>It may</legend>
        {scopes.map((s) => <label key={s.id} className="check" style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={sel.includes(s.id)} onChange={() => setSel((x) => x.includes(s.id) ? x.filter((y) => y !== s.id) : [...x, s.id])} />{s.label}</label>)}
      </fieldset>
      <div className="field"><label htmlFor="role">At most this role</label><select id="role" className="input" value={role} onChange={(e) => setRole(e.target.value)}>{roles.map((r) => <option key={r} value={r}>{r}</option>)}</select></div>
      {bases.length > 0 && <fieldset style={{ border: 0, padding: 0 }}><legend style={{ fontWeight: 600, marginBottom: 6 }}>Bases (leave all unticked for every base you can access)</legend>
        {bases.map((b) => <label key={b.id} className="check" style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={only.includes(b.id)} onChange={() => setOnly((x) => x.includes(b.id) ? x.filter((y) => y !== b.id) : [...x, b.id])} />{b.name}</label>)}
      </fieldset>}
      {err && <div className="notice bad" role="alert">{err}</div>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary btn-lg" disabled={busy || !sel.length} onClick={async () => { setBusy(true); setErr(""); const r = await authorizeMcpClientAction(query, sel, role, only); if (r.ok) location.href = r.data; else { setErr(r.error); setBusy(false); } }}>Allow</button>
        <button className="btn btn-lg" disabled={busy} onClick={() => { const u = new URL(query.redirect_uri); u.searchParams.set("error", "access_denied"); if (query.state) u.searchParams.set("state", query.state); location.href = u.toString(); }}>Deny</button>
      </div>
    </div>
  );
}
