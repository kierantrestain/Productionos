"use server";
/** Form respondent actions (share links). Each is narrowly scoped by the forms engine; nothing else is reachable. */
import { cookies } from "next/headers";
import { toResult } from "@/server/errors";
import { formByToken, submitForm, unlockForm } from "@/server/platform/forms";
import { passwordCookie, requestAccess } from "@/server/platform/form-access";
import { hit } from "@/server/rate-limit";

export async function submitFormAction(token: string, input: { answers: Record<string, unknown>; submissionKey: string; session: string; link?: string | null }) {
  return toResult(async () => {
    const def = await formByToken(token);
    const r = await submitForm(def, await requestAccess(token, input.link), { answers: input.answers, submissionKey: input.submissionKey, session: input.session });
    return { ok: true, duplicate: r.duplicate };
  });
}

export async function unlockFormAction(token: string, password: string) {
  return toResult(async () => {
    if (!(await hit("form-password", token, 10, 300)).ok) throw new Error("Too many attempts. Try again in a few minutes.");
    const { proof } = await unlockForm(token, String(password ?? "").slice(0, 200));
    (await cookies()).set(passwordCookie(token), proof, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 12 * 3600 });
    return true;
  });
}
