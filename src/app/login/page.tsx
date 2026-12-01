import Link from "next/link";
import { redirect } from "next/navigation";
import { getContext } from "@/server/auth/request";
import { needsSetup, signupMode } from "@/server/auth/account";
import { AuthShell } from "@/components/auth/auth-shell";
import { AuthForm } from "@/components/auth/auth-form";
import { loginAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; sso_error?: string; reset?: string; verified?: string }> }) {
  if (await getContext()) redirect("/");
  if (await needsSetup()) redirect("/setup");
  const { next, sso_error, reset, verified } = await searchParams;
  const open = signupMode() === "open";
  return (
    <AuthShell title="Sign in" subtitle={open ? <>New to Bang On OS? <Link href="/signup">Create an organisation</Link></> : "Use the account you were invited with."}>
      {reset && <div className="notice" role="status" style={{ marginBottom: 14 }}>Your password was changed. Sign in with the new one.</div>}
      {verified && <div className="notice" role="status" style={{ marginBottom: 14 }}>Email confirmed. Sign in to continue.</div>}
      {sso_error && <div className="notice warn" role="alert" style={{ marginBottom: 14 }}>{sso_error}</div>}
      <AuthForm action={loginAction} orgField hidden={{ next: next ?? "/" }} submit="Sign in" pendingLabel="Signing in…"
        fields={[{ name: "email", label: "Email", type: "email", autoComplete: "username" }, { name: "password", label: "Password", type: "password", autoComplete: "current-password" }]} />
      <p style={{ marginTop: 12, fontSize: 13 }}><Link href="/forgot-password">Forgot your password?</Link></p>
      <form action="/api/auth/sso/start" method="get" className="row" style={{ gap: 8, marginTop: 18, paddingTop: 18, borderTop: "1px solid var(--border)" }}>
        <input name="org" aria-label="Workspace ID for single sign-on" placeholder="Workspace ID" required style={{ flex: 1, minWidth: 0 }} className="input" />
        <button className="btn">Sign in with SSO</button>
      </form>
    </AuthShell>
  );
}
