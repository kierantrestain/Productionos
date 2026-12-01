import { NextResponse } from "next/server";
import { toResult } from "@/server/errors";
import { formByToken, formChoices } from "@/server/platform/forms";
import { requestAccess } from "@/server/platform/form-access";
import { hit } from "@/server/rate-limit";

/** Linked-record choices for a form question: only the published view, signed refs, search-throttled. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
  if (!(await hit("form-choices", `${token}:${ip}`, 120, 60)).ok) return NextResponse.json({ error: "Too many searches. Slow down a little." }, { status: 429 });
  const body = await req.json().catch(() => null) as { questionId?: string; lineFieldId?: string; q?: string; answers?: Record<string, unknown>; link?: string } | null;
  if (!body?.questionId) return NextResponse.json({ error: "Missing question." }, { status: 400 });
  const r = await toResult(async () => formChoices(await formByToken(token), await requestAccess(token, body.link), { questionId: body.questionId!, lineFieldId: body.lineFieldId, q: body.q, answers: body.answers ?? {} }));
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.code === "not_found" ? 404 : r.code === "unauthenticated" || r.code === "password_required" ? 401 : r.code === "forbidden" ? 403 : 400 });
  return NextResponse.json(r.data);
}
