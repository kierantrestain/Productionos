import "../../platform.css";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError } from "@/server/errors";
import { formByToken, formPayload } from "@/server/platform/forms";
import { requestAccess } from "@/server/platform/form-access";
import { FormPassword, PublicFormClient } from "@/components/forms/public-form-client";
import type { RenderForm } from "@/components/forms/form-renderer";
import { prefillFrom } from "@/lib/platform/form-logic";

export const dynamic = "force-dynamic";
export const metadata = { title: "Form", robots: { index: false } };

export default async function PublicFormPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { token } = await params; const sp = await searchParams;
  const link = typeof sp.l === "string" ? sp.l : null; const embed = sp.embed === "1";
  let def: Awaited<ReturnType<typeof formByToken>>;
  try { def = await formByToken(token); } catch { notFound(); }
  let form: Awaited<ReturnType<typeof formPayload>> | null = null; let blocked: AppError | null = null;
  try { form = await formPayload(def, await requestAccess(token, link)); } catch (e) { if (e instanceof AppError) blocked = e; else throw e; }
  const here = `/form/${token}${link ? `?l=${encodeURIComponent(link)}` : ""}`;
  const shell = (body: React.ReactNode) => (
    <div className={embed ? "form-page form-embed" : "form-page"} style={{ minHeight: embed ? undefined : "100dvh" }}>
      <main className="form-card">{!embed && <div className="form-band" style={{ background: `var(--color-text-${def.base.color})` }} />}{body}</main>
      {!embed && <p style={{ textAlign: "center", fontSize: 12, color: "var(--color-text-secondary)", marginTop: 16 }}>Powered by Bang On OS · Never submit passwords through this form.</p>}
    </div>
  );
  if (blocked) {
    const title = def.cfg.title || def.view.name;
    if (blocked.code === "password_required") return shell(<FormPassword token={token} title={title} />);
    return shell(<div style={{ padding: 40, textAlign: "center" }}><h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>{title}</h1><p>{blocked.message}</p>
      {blocked.code === "unauthenticated" && <Link className="fr-submit" style={{ display: "inline-flex", alignItems: "center", marginTop: 16, textDecoration: "none" }} href={`/login?next=${encodeURIComponent(here)}`}>Sign in</Link>}</div>);
  }
  const f = form!;
  if (f.closed) return shell(<div style={{ padding: 40, textAlign: "center" }}><h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>{f.title}</h1><p>This form is closed and is no longer accepting responses.</p></div>);
  // Plain URL pre-fill only for visible, non-relational questions; signed values win.
  const url = prefillFrom(sp, f.items.filter((x) => x.f).flatMap((x) => [x.f!.name, ...(x.label ? [x.label] : [])].map((name) => ({ fieldId: x.fieldId, name, type: x.f!.type, hidden: x.hidden, choices: x.f!.options?.choices }))));
  const initial = { ...url, ...f.initial };
  return shell(<PublicFormClient token={token} link={link} embed={embed} form={{ ...f, initial } as unknown as RenderForm} />);
}
