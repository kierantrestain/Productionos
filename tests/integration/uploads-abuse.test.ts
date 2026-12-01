/**
 * Upload limits, storage quotas, file ownership and abuse prevention (real PostgreSQL + the configured
 * storage provider). Public form uploads: size/type/content checks, per-response quotas, per-table
 * throttling, session-bound ownership, single use, cross-form isolation, expiry purge. Record attachments:
 * role checks, organisation isolation, removal, integrity verification.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { closeDb, db } from "@/db";
import { baseAttachments } from "@/db/schema";
import { createBaseFromSpec } from "@/server/platform/spec";
import { createView, loadBaseStructure, updateView, updateViewConfig } from "@/server/platform/schema";
import { createRecords } from "@/server/platform/records";
import * as F from "@/server/platform/forms";
import { readRecordAttachment, removeRecordAttachment, uploadRecordAttachment } from "@/server/platform/attachments";
import { storage } from "@/server/storage";
import { makeOrg, makeUser } from "../support/factory";
import type { Ctx } from "@/server/auth/context";

let owner: Ctx; let editor: Ctx; let reader: Ctx; let outsider: Ctx;
const Fid: Record<string, string> = {}; const T: Record<string, string> = {}; const tokens: Record<string, string> = {};
const pub = { session: null };
const txt = (s = "hello") => ({ name: "note.txt", type: "text/plain", bytes: Buffer.from(s) });
const S = (c: string) => `session-${c.repeat(12)}`;
async function form(table: string, name: string) {
  const v = await createView(owner, T[table], { name, type: "form" });
  await updateViewConfig(owner, v.id, { form: { title: name, access: { mode: "public" }, items: [{ fieldId: Fid[`${table}.Ref`] }, { fieldId: Fid[`${table}.Evidence`] }] } } as never);
  await F.publishForm(owner, v.id);
  tokens[name] = (await updateView(owner, v.id, { share: true })).shareToken!;
  return v.id;
}
const def = (name: string) => F.formByToken(tokens[name]);
const up = async (name: string, session: string, file = txt()) => F.uploadFormFile(await def(name), pub, { fieldId: Fid[`${name.split(" ")[0]}.Evidence`], session, ...file });

beforeAll(async () => {
  const org = await makeOrg("Uploads");
  owner = await makeUser(org.id, "owner"); editor = await makeUser(org.id, "editor"); reader = await makeUser(org.id, "reader");
  outsider = await makeUser((await makeOrg("Elsewhere")).id, "owner");
  const tbl = (name: string) => ({ name, fields: [{ name: "Ref", type: "singleLineText" as const }, { name: "Evidence", type: "attachment" as const }, { name: "Note", type: "singleLineText" as const }] });
  const r = await createBaseFromSpec(owner, { name: "Files", tables: [tbl("Claims"), tbl("Quota"), tbl("Burst"), tbl("Docs")] });
  Object.assign(T, r.tableIds);
  const st = await loadBaseStructure(owner, r.baseId);
  for (const f of st.fields) Fid[`${st.tables.find((t) => t.id === f.tableId)!.name}.${f.name}`] = f.id;
  await form("Claims", "Claims form"); await form("Quota", "Quota form"); await form("Burst", "Burst form"); await form("Docs", "Docs form");
});
afterAll(async () => { await closeDb(); });

describe("public form uploads: content checks", () => {
  it("refuses empty, oversized, executable/script, disallowed and mislabelled files", async () => {
    const s = S("a");
    await expect(up("Claims form", s, { name: "e.txt", type: "text/plain", bytes: Buffer.alloc(0) })).rejects.toThrow(/empty/);
    await expect(up("Claims form", s, { name: "big.pdf", type: "application/pdf", bytes: Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(10 * 1024 * 1024)]) })).rejects.toThrow(/10 MB/);
    for (const name of ["run.exe", "x.svg", "page.html", "s.sh", "m.js"]) await expect(up("Claims form", s, { name, type: "application/octet-stream", bytes: Buffer.from("x") })).rejects.toThrow(/isn't allowed/);
    await expect(up("Claims form", s, { name: "p.htm.txt", type: "text/html", bytes: Buffer.from("<script>") })).rejects.toThrow(/isn't allowed/);
    await expect(up("Claims form", s, { name: "a.jpg", type: "image/jpeg", bytes: Buffer.from("not jpeg") })).rejects.toThrow(/valid JPEG/);
    await expect(up("Claims form", s, { name: "a.pdf", type: "application/pdf", bytes: Buffer.from("MZ\x90\x00") })).rejects.toThrow(/valid PDF/);
    // Filenames can't inject headers or paths.
    const ok = await up("Claims form", s, { name: "../../etc/\"passwd\r\n.txt", type: "text/plain", bytes: Buffer.from("x") });
    expect(ok.filename).not.toMatch(/[\r\n"/\\]/);
  });

  it("refuses bad sessions, non-file questions and fields not on the form", async () => {
    const d = await def("Claims form");
    for (const session of ["", "short", "has spaces in it!!", "x".repeat(65)]) await expect(F.uploadFormFile(d, pub, { fieldId: Fid["Claims.Evidence"], session, ...txt() })).rejects.toThrow(/Reload the form/);
    await expect(F.uploadFormFile(d, pub, { fieldId: Fid["Claims.Ref"], session: S("a"), ...txt() })).rejects.toThrow(/doesn't accept files/);
    await expect(F.uploadFormFile(d, pub, { fieldId: Fid["Claims.Note"], session: S("a"), ...txt() })).rejects.toThrow(/doesn't accept files/);
    await expect(F.uploadFormFile(d, pub, { fieldId: Fid["Quota.Evidence"], session: S("a"), ...txt() })).rejects.toThrow(/doesn't accept files/);
  });
});

describe("public form uploads: quotas and throttling", () => {
  it("caps files per response", async () => {
    const s = S("q");
    for (let i = 0; i < 20; i++) await up("Quota form", s);
    await expect(up("Quota form", s)).rejects.toThrow(/upload limit for one response/);
  });

  it("caps total bytes per response", async () => {
    const s = S("r");
    const pdf = (n: number) => ({ name: "d.pdf", type: "application/pdf", bytes: Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(n - 5)]) });
    for (let i = 0; i < 6; i++) await up("Docs form", s, pdf(10 * 1024 * 1024)); // 60 MB: exactly at the cap
    await expect(up("Docs form", s, txt("1"))).rejects.toThrow(/upload limit for one response/);
    // A different response (session) has its own allowance.
    await expect(up("Docs form", S("s"))).resolves.toMatchObject({ size: 5 });
  }, 60_000);

  it("throttles anonymous uploads per table across sessions", async () => {
    for (let i = 0; i < 30; i++) await up("Burst form", `session-burst${String(i).padStart(8, "0")}`);
    await expect(up("Burst form", S("z"))).rejects.toThrow(/Too many uploads/);
    // Other tables are unaffected.
    await expect(up("Claims form", S("z"))).resolves.toBeTruthy();
  });

  it("refuses uploads to a closed form", async () => {
    const v = await createView(owner, T.Claims, { name: "Closed", type: "form" });
    await updateViewConfig(owner, v.id, { form: { title: "Closed", closed: true, access: { mode: "public" }, items: [{ fieldId: Fid["Claims.Evidence"] }] } } as never);
    await F.publishForm(owner, v.id);
    const tok = (await updateView(owner, v.id, { share: true })).shareToken!;
    await expect(F.uploadFormFile(await F.formByToken(tok), pub, { fieldId: Fid["Claims.Evidence"], session: S("c"), ...txt() })).rejects.toThrow(/closed/);
  });
});

describe("file ownership", () => {
  it("a file belongs to the response session that uploaded it, is single-use and can't cross forms", async () => {
    const mine = S("m"), theirs = S("t");
    const a = await up("Claims form", mine);
    const d = await def("Claims form");
    await expect(F.submitForm(d, pub, { session: theirs, answers: { [Fid["Claims.Ref"]]: "steal", [Fid["Claims.Evidence"]]: [{ id: a.id }] } })).rejects.toThrow(/expired or isn't part/);
    // The same file can't be claimed through a different form/table even with the right session.
    const quota = await def("Burst form");
    await expect(F.submitForm(quota, pub, { session: mine, answers: { [Fid["Burst.Ref"]]: "cross", [Fid["Burst.Evidence"]]: [{ id: a.id }] } })).rejects.toThrow();
    const r = await F.submitForm(d, pub, { session: mine, answers: { [Fid["Claims.Ref"]]: "mine", [Fid["Claims.Evidence"]]: [{ id: a.id }] } });
    // Already attached: a second response can't reuse it.
    await expect(F.submitForm(d, pub, { session: mine, submissionKey: "another-response-key-01", answers: { [Fid["Claims.Ref"]]: "again", [Fid["Claims.Evidence"]]: [{ id: a.id }] } })).rejects.toThrow(/expired or isn't part/);
    // Readable by the organisation through the record; never by another organisation.
    await expect(readRecordAttachment(owner, a.id)).resolves.toMatchObject({ meta: { recordId: r.id } });
    await expect(readRecordAttachment(outsider, a.id)).rejects.toThrow();
  });

  it("unclaimed uploads aren't readable and are purged with their bytes after a day", async () => {
    const a = await up("Claims form", S("u"));
    await expect(readRecordAttachment(owner, a.id)).rejects.toThrow(); // not on any record yet
    const [row] = await db.select().from(baseAttachments).where(eq(baseAttachments.id, a.id));
    await F.purgeUnclaimedUploads(new Date(Date.now() + 25 * 3600_000));
    const [after] = await db.select().from(baseAttachments).where(eq(baseAttachments.id, a.id));
    expect(after.deletedAt).not.toBeNull();
    await expect(storage().get(row.storageKey)).rejects.toThrow();
    // Claimed files are never purged.
    const claimed = await db.select().from(baseAttachments).where(and(eq(baseAttachments.tableId, T.Claims), isNull(baseAttachments.deletedAt)));
    expect(claimed.some((x) => x.recordId)).toBe(true);
  });
});

describe("record attachments", () => {
  it("enforce roles and organisation isolation, size and type limits, removal and integrity", async () => {
    const [recId] = await createRecords(owner, T.Claims, [{ [Fid["Claims.Ref"]]: "R1" }]);
    const input = { recordId: recId, fieldId: Fid["Claims.Evidence"], ...txt("evidence") };
    await expect(uploadRecordAttachment(reader, input)).rejects.toThrow(/edit records|can't/i);
    await expect(uploadRecordAttachment(outsider, input)).rejects.toThrow(/not found/i);
    await expect(uploadRecordAttachment(editor, { ...input, name: "x.exe" })).rejects.toThrow(/isn't allowed/);
    await expect(uploadRecordAttachment(editor, { ...input, bytes: Buffer.alloc(25 * 1024 * 1024 + 1) })).rejects.toThrow(/25 MB/);
    const v = await uploadRecordAttachment(editor, { ...input, type: "text/html" });
    expect(v.type).toBe("application/octet-stream"); // never served back as an active content type
    await expect(readRecordAttachment(reader, v.id)).resolves.toMatchObject({ meta: { id: v.id } });
    await expect(readRecordAttachment(outsider, v.id)).rejects.toThrow();
    // Tampered bytes are detected on read.
    const [row] = await db.select().from(baseAttachments).where(eq(baseAttachments.id, v.id));
    await storage().put(row.storageKey, Buffer.from("tampered"), "text/plain");
    await expect(readRecordAttachment(owner, v.id)).rejects.toThrow(/Integrity check failed/);
    // Removal: readers can't, editors can; removed files are no longer served.
    await expect(removeRecordAttachment(reader, v.id)).rejects.toThrow(/edit records|can't/i);
    await removeRecordAttachment(editor, v.id);
    await expect(readRecordAttachment(owner, v.id)).rejects.toThrow();
  });
});
