-- Forms Studio: submission log (idempotency, limits, history, failures), published versions, upload claims,
-- and an installation signing secret for signed form links. Additive only.
CREATE TABLE IF NOT EXISTS "system_secrets" (
  "name" text PRIMARY KEY,
  "value" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "form_submissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "view_id" uuid NOT NULL REFERENCES "base_views"("id") ON DELETE CASCADE,
  "table_id" uuid NOT NULL,
  "record_id" uuid,
  "mode" text NOT NULL DEFAULT 'create',
  "status" text NOT NULL,
  "error" text,
  "submission_key" text,
  "respondent_user_id" uuid,
  "respondent_key" text,
  "link_nonce" text,
  "version" integer,
  "related" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "form_submissions_key" ON "form_submissions" ("view_id", "submission_key") WHERE "submission_key" IS NOT NULL AND "status" = 'accepted';
CREATE UNIQUE INDEX IF NOT EXISTS "form_submissions_nonce" ON "form_submissions" ("view_id", "link_nonce") WHERE "link_nonce" IS NOT NULL AND "status" = 'accepted';
CREATE INDEX IF NOT EXISTS "form_submissions_view" ON "form_submissions" ("view_id", "created_at" DESC);
CREATE TABLE IF NOT EXISTS "form_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "view_id" uuid NOT NULL REFERENCES "base_views"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "config" jsonb NOT NULL,
  "published_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("view_id", "version")
);
ALTER TABLE "base_attachments" ADD COLUMN IF NOT EXISTS "claim_hash" text;
