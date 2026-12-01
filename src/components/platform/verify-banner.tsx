"use client";
import { useState } from "react";
import { resendVerificationAction } from "@/app/actions";

/** Shown until the signed-in user confirms their email address. */
export function VerifyBanner() {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [note, setNote] = useState("");
  return (
    <div role="status" className="notice warn" style={{ margin: "12px 16px 0", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ flex: 1, minWidth: 200 }}>Confirm your email address to invite people, create API tokens and connect services.</span>
      {state === "sent" ? <span>{note}</span> : (
        <button className="btn btn-sm" disabled={state === "sending"} onClick={async () => {
          setState("sending");
          const r = await resendVerificationAction();
          if (r.ok) { setState("sent"); setNote(r.data.delivered ? "Sent — check your inbox." : "Email delivery isn't configured on this installation. Ask your administrator."); }
          else { setState("error"); setNote(r.error); }
        }}>{state === "sending" ? "Sending…" : "Resend confirmation email"}</button>
      )}
      {state === "error" && <span>{note}</span>}
    </div>
  );
}
