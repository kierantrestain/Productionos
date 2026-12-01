/**
 * Compatibility layer for share-link forms. All logic lives in the shared forms engine (`./forms`):
 * access modes, published choices, line items, signed links, limits, versions and upload claims.
 */
import { formByToken, formPayload, submitForm, uploadFormFile, type AccessInput } from "./forms";

/** Load a shared form as an anonymous visitor would see it. */
export async function loadPublicForm(token: string, access: AccessInput = {}) {
  const def = await formByToken(token);
  const form = await formPayload(def, access);
  return { view: def.view, table: def.table, form: { ...form, fields: form.items.filter((x) => x.f).map((x) => ({ ...x, f: x.f! })) } };
}

export async function submitPublicForm(token: string, values: Record<string, unknown>, opts: { access?: AccessInput; submissionKey?: string; session?: string } = {}) {
  const def = await formByToken(token);
  return submitForm(def, opts.access ?? {}, { answers: values, submissionKey: opts.submissionKey, session: opts.session });
}

export async function uploadPublicFormFile(token: string, fieldId: string, file: { name: string; type: string; bytes: Buffer }, opts: { access?: AccessInput; session: string }) {
  const def = await formByToken(token);
  return uploadFormFile(def, opts.access ?? {}, { fieldId, session: opts.session, ...file });
}
