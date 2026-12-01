import { NextResponse } from "next/server";
import { toResult } from "@/server/errors";
import { formByToken, uploadFormFile } from "@/server/platform/forms";
import { requestAccess } from "@/server/platform/form-access";

export const maxDuration = 60;

/** Form file upload: multipart `file`, `fieldId`, `session` (and `link` for signed links). Bound to that form session. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (Number(req.headers.get("content-length") ?? 0) > 10 * 1024 * 1024 + 64 * 1024) return NextResponse.json({ error: "Files must be 10 MB or smaller." }, { status: 413 });
  let form: FormData;
  try { form = await req.formData(); } catch { return NextResponse.json({ error: "Send multipart/form-data." }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file." }, { status: 400 });
  const r = await toResult(async () => uploadFormFile(await formByToken(token), await requestAccess(token, String(form.get("link") ?? "") || null), { fieldId: String(form.get("fieldId") ?? ""), session: String(form.get("session") ?? ""), name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) }));
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.code === "not_found" ? 404 : 400 });
  return NextResponse.json({ ok: true, attachment: r.data });
}
