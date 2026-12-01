"use client";
/** Share-link form: wires the shared renderer to the public endpoints (choices, uploads, submit). */
import { useMemo, useState } from "react";
import { FormRenderer, type FormApi, type RenderForm } from "./form-renderer";
import { submitFormAction, unlockFormAction } from "@/app/form-actions";

const sessionId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9_-]/g, "");

export function PublicFormClient({ token, form, link, embed }: { token: string; form: RenderForm; link?: string | null; embed?: boolean }) {
  const session = useMemo(sessionId, []);
  const api: FormApi = {
    choices: async (questionId, lineFieldId, q, answers) => {
      const r = await fetch(`/api/forms/${token}/choices`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ questionId, lineFieldId, q, answers, link }) }).then((x) => x.json()).catch(() => ({ error: "Couldn't load choices. Check your connection." }));
      return r;
    },
    upload: async (fieldId, file) => {
      const fd = new FormData(); fd.append("file", file); fd.append("fieldId", fieldId); fd.append("session", session); if (link) fd.append("link", link);
      const r = await fetch(`/api/forms/${token}/upload`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => ({ error: "Upload failed. Check your connection." }));
      return r.attachment ?? { error: r.error ?? "Upload failed." };
    },
    submit: async ({ answers, submissionKey }) => { const r = await submitFormAction(token, { answers, submissionKey, session, link }); return r.ok ? null : r.error; },
  };
  return <FormRenderer form={form} api={api} embed={embed} />;
}

export function FormPassword({ token, title }: { token: string; title: string }) {
  const [pw, setPw] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <form style={{ padding: 32 }} onSubmit={async (e) => { e.preventDefault(); setBusy(true); const r = await unlockFormAction(token, pw); setBusy(false); if (r.ok) window.location.reload(); else setErr(r.error); }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>{title}</h1>
      <p style={{ color: "var(--color-text-secondary)", marginBottom: 14 }}>This form is password-protected.</p>
      <label htmlFor="form-pw" style={{ fontWeight: 600, display: "block", marginBottom: 6 }}>Password</label>
      <input id="form-pw" type="password" autoComplete="current-password" className="ui-input" value={pw} onChange={(e) => setPw(e.target.value)} style={{ width: "100%", marginBottom: 12 }} />
      {err && <p role="alert" style={{ color: "var(--color-text-error)", marginBottom: 10 }}>{err}</p>}
      <button type="submit" className="fr-submit" disabled={busy || !pw}>{busy ? "Checking…" : "Continue"}</button>
    </form>
  );
}
