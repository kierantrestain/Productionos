import { redirect } from "next/navigation";
import { needsSetup, setupTokenRequired } from "@/server/auth/account";
import { AuthShell } from "@/components/auth/auth-shell";
import { AuthForm, type AuthField } from "@/components/auth/auth-form";
import { setupAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up Bang On OS" };

/** Dedicated installations only: create the first owner once, guarded by the installer's SETUP_TOKEN. */
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  if (!(await needsSetup())) redirect("/login");
  const { token } = await searchParams;
  const fields: AuthField[] = [
    ...(setupTokenRequired() ? [{ name: "setupToken", label: "Setup token (printed by the installer)", type: "password", autoComplete: "off", defaultValue: token }] : []),
    { name: "orgName", label: "Organisation name", placeholder: "Acme Ltd", autoComplete: "organization" },
    { name: "name", label: "Your name", autoComplete: "name" },
    { name: "email", label: "Email", type: "email", autoComplete: "username" },
    { name: "password", label: "Password (10+ characters)", type: "password", minLength: 10, autoComplete: "new-password" },
  ];
  return (
    <AuthShell wide eyebrow="First-run setup" title="Create the first administrator" subtitle="This creates your organisation, its first owner and the installation administrator. It works once — afterwards, invite your team from Settings → Members.">
      <AuthForm action={setupAction} fields={fields} submit="Create organisation" pendingLabel="Setting up…"
        extra={<label className="check"><input type="checkbox" name="demo" /> Also create a separate, clearly labelled demo workspace with fictional sample data</label>} />
    </AuthShell>
  );
}
