import Link from "next/link";
import { cookies } from "next/headers";
import { inviteInfo } from "@/server/auth/account";
import { SESSION_COOKIE, userFromToken } from "@/server/auth/sessions";
import { ROLE_LABELS } from "@/lib/permissions";
import { AuthShell } from "@/components/auth/auth-shell";
import { AuthForm } from "@/components/auth/auth-form";
import { acceptInviteAction } from "../../actions";
import { AcceptAsMe } from "./accept";

export const dynamic = "force-dynamic";
export const metadata = { title: "Accept invitation" };

/**
 * New people create an account here. Existing accounts must be signed in as the invited address —
 * the link alone never grants access to an existing account.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await inviteInfo(token);
  if (!info) return <AuthShell title="Invitation not valid" subtitle="This invitation is invalid, has expired, was revoked or was already used. Ask the person who invited you for a new one."><Link className="btn" href="/login">Sign in</Link></AuthShell>;
  const role = ROLE_LABELS[info.role] ?? info.role;
  const me = await userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (info.existingAccount) {
    if (me && me.email === info.email) return <AuthShell title={`Join ${info.orgName}`} subtitle={`You've been invited as ${role}.`}><AcceptAsMe token={token} /></AuthShell>;
    return (
      <AuthShell title={`Join ${info.orgName}`} subtitle={`This invitation is for ${info.email}, which already has an account. Sign in as ${info.email} to accept it.`}>
        {me && <div className="notice warn" role="note" style={{ marginBottom: 14 }}>You&apos;re signed in as {me.email}. Sign out first, then sign in as {info.email}.</div>}
        <Link className="btn btn-primary" href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}>Sign in to accept</Link>
      </AuthShell>
    );
  }
  return (
    <AuthShell title={`Join ${info.orgName}`} subtitle={`You've been invited as ${role}. Create your account to accept.`}>
      <AuthForm action={acceptInviteAction} hidden={{ token }} submit="Create account and join" pendingLabel="Joining…" fields={[
        { name: "email", label: "Email", type: "email", defaultValue: info.email, readOnly: true, required: false },
        { name: "name", label: "Full name", autoComplete: "name" },
        { name: "password", label: "Password (10+ characters)", type: "password", minLength: 10, autoComplete: "new-password" },
      ]} />
    </AuthShell>
  );
}
