import Link from "next/link";
import { verifyEmail } from "@/server/auth/account";
import { AuthShell } from "@/components/auth/auth-shell";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";
export const metadata = { title: "Confirm your email" };

export default async function VerifyEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let error: string | null = null;
  try { await verifyEmail(token); } catch (e) { error = e instanceof AppError ? e.message : "This link couldn't be checked. Try again."; }
  return error
    ? <AuthShell title="Link not valid" subtitle={error}><Link className="btn" href="/">Go to Bang On OS</Link></AuthShell>
    : <AuthShell title="Email confirmed" subtitle="Thanks — your email address is verified."><Link className="btn btn-primary" href="/">Continue</Link></AuthShell>;
}
