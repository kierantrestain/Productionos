"use client";
import { useActionState } from "react";

export type AuthField = { name: string; label: string; type?: string; autoComplete?: string; required?: boolean; minLength?: number; placeholder?: string; defaultValue?: string; readOnly?: boolean };
type State = { error?: string; info?: string; needsOrg?: boolean };

/** One accessible form for every auth flow; the server action owns validation and redirects. */
export function AuthForm({ action, fields, hidden, submit, pendingLabel, extra, orgField }: {
  action: (prev: State, form: FormData) => Promise<State>;
  fields: AuthField[]; hidden?: Record<string, string>; submit: string; pendingLabel?: string; extra?: React.ReactNode;
  /** Shown when the server says the account has no organisation yet (login → create organisation). */
  orgField?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {} as State);
  const all = state?.needsOrg && orgField ? [...fields, { name: "orgName", label: "New organisation name", required: true, placeholder: "Acme Ltd" }] : fields;
  return (
    <form action={formAction} className="stack" style={{ gap: 14 }}>
      {Object.entries(hidden ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {all.map((f) => (
        <div className="field" key={f.name}>
          <label htmlFor={f.name}>{f.label}</label>
          <input id={f.name} name={f.name} type={f.type ?? "text"} autoComplete={f.autoComplete} required={f.required ?? true} minLength={f.minLength}
            placeholder={f.placeholder} defaultValue={f.defaultValue} readOnly={f.readOnly} className="input" style={{ height: 40 }} />
        </div>
      ))}
      {extra}
      {state?.info && <div className="notice" role="status">{state.info}</div>}
      {state?.error && <div className="notice bad" role="alert">{state.error}</div>}
      <button className="btn btn-primary btn-lg" disabled={pending}>{pending ? (pendingLabel ?? "Working…") : state?.needsOrg && orgField ? "Create organisation" : submit}</button>
    </form>
  );
}
