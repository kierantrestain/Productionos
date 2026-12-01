import Link from "next/link";
import { redirect } from "next/navigation";
import { getContext } from "@/server/auth/request";
import { checkAuthorizeRequest } from "@/server/mcp/oauth";
import { listBases } from "@/server/platform/schema";
import { AppError } from "@/server/errors";
import { AuthShell } from "@/components/auth/auth-shell";
import { ConsentForm } from "./consent";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect an AI client" };

const SCOPE_TEXT: Record<string, string> = {
  "workspace:read": "See your bases, their tables and fields", "records:read": "Read records you can see", "records:write": "Create and edit records (deletions always need your approval)",
  "schema:propose": "Propose new fields (a creator approves)", "apps:propose": "Propose app changes", "workflows:run": "Run automations on records", "tasks:read": "See approvals and agent tasks", "tasks:write": "Create and update agent tasks",
};

/** OAuth consent: the signed-in person decides what an external AI client may do in this organisation. */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const ctx = await getContext();
  if (!ctx) redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${new URLSearchParams(q as Record<string, string>)}`)}`);
  let checked;
  try { checked = await checkAuthorizeRequest(q); }
  catch (e) { return <AuthShell title="Can't connect this client" subtitle={e instanceof AppError ? e.message : "Invalid request."}><Link className="btn" href="/">Back to Bang On OS</Link></AuthShell>; }
  const bases = (await listBases(ctx)).map((b) => ({ id: b.id, name: b.name }));
  return (
    <AuthShell wide eyebrow="External AI client" title={`Connect “${checked.client.name}”`} subtitle={<>It will act as you in <strong>{ctx.orgName}</strong>, never with more access than you have, and it will send you back to <code>{new URL(q.redirect_uri!).host}</code>.</>}>
      <ConsentForm query={q as Record<string, string>} scopes={checked.scopes.map((s) => ({ id: s, label: SCOPE_TEXT[s] ?? s }))} bases={bases} myRole={ctx.platformRole} />
    </AuthShell>
  );
}
