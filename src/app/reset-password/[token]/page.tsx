import { AuthShell } from "@/components/auth/auth-shell";
import { AuthForm } from "@/components/auth/auth-form";
import { resetPasswordAction } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <AuthShell title="Choose a new password" subtitle="This signs you out on every other device.">
      <AuthForm action={resetPasswordAction} hidden={{ token }} submit="Save new password" pendingLabel="Saving…" fields={[
        { name: "password", label: "New password (10+ characters)", type: "password", minLength: 10, autoComplete: "new-password" },
        { name: "confirm", label: "Confirm new password", type: "password", minLength: 10, autoComplete: "new-password" },
      ]} />
    </AuthShell>
  );
}
