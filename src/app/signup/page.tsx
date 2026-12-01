import Link from "next/link";
import { redirect } from "next/navigation";
import { getContext } from "@/server/auth/request";
import { signupMode } from "@/server/auth/account";
import { AuthShell } from "@/components/auth/auth-shell";
import { AuthForm } from "@/components/auth/auth-form";
import { signupAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create your organisation" };

export default async function SignupPage() {
  if (await getContext()) redirect("/");
  if (signupMode() !== "open") {
    return <AuthShell title="Invitation only" subtitle="This installation doesn't allow public registration. Ask an owner of your organisation to invite you."><Link className="btn" href="/login">Back to sign in</Link></AuthShell>;
  }
  return (
    <AuthShell wide title="Create your organisation" eyebrow="Get started" subtitle={<>Already have an account? <Link href="/login">Sign in</Link></>}>
      <AuthForm action={signupAction} submit="Create organisation" pendingLabel="Creating your organisation…" fields={[
        { name: "orgName", label: "Organisation name", placeholder: "Acme Ltd", autoComplete: "organization" },
        { name: "name", label: "Your name", autoComplete: "name" },
        { name: "email", label: "Work email", type: "email", autoComplete: "username" },
        { name: "password", label: "Password (10+ characters)", type: "password", minLength: 10, autoComplete: "new-password" },
      ]} extra={<p className="muted" style={{ fontSize: 12, margin: 0 }}>You&apos;ll be the owner of the new organisation. We&apos;ll send a link to confirm your email.</p>} />
    </AuthShell>
  );
}
