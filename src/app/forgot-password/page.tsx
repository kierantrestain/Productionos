import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { AuthForm } from "@/components/auth/auth-form";
import { mailStatus } from "@/server/integrations/providers";
import { forgotPasswordAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  const mail = mailStatus();
  return (
    <AuthShell title="Reset your password" subtitle={<>Remembered it? <Link href="/login">Sign in</Link></>}>
      {!mail.enabled && <div className="notice warn" role="note" style={{ marginBottom: 14 }}>Email delivery isn&apos;t configured on this installation, so reset links can&apos;t be emailed. Ask your organisation owner or installation administrator for help.</div>}
      <AuthForm action={forgotPasswordAction} submit="Send reset link" pendingLabel="Sending…" fields={[{ name: "email", label: "Email", type: "email", autoComplete: "username" }]} />
    </AuthShell>
  );
}
