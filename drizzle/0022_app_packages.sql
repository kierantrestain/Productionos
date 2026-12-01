CREATE TABLE IF NOT EXISTS "org_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "version" integer NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "package" jsonb NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "archived_at" timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS "org_templates_key_version" ON "org_templates" ("org_id","key","version");
-- Release channels: staging builds and publish approval.
ALTER TABLE "app_versions" ADD COLUMN IF NOT EXISTS "channel" text DEFAULT 'production' NOT NULL;
ALTER TABLE "apps" ADD COLUMN IF NOT EXISTS "staging_version_id" uuid;
