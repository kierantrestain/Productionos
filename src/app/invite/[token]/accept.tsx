"use client";
import { useState } from "react";
import { acceptInviteAsMeAction } from "../../actions";

export function AcceptAsMe({ token }: { token: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack" style={{ gap: 12 }}>
      {error && <div className="notice bad" role="alert">{error}</div>}
      <button className="btn btn-primary btn-lg" disabled={busy} onClick={async () => { setBusy(true); const r = await acceptInviteAsMeAction(token); if (r && !r.ok) { setError(r.error); setBusy(false); } }}>{busy ? "Joining…" : "Accept invitation"}</button>
    </div>
  );
}
