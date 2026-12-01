-- Automation reliability: wait leases, immutable definition history.
ALTER TABLE "automation_waits" ADD COLUMN IF NOT EXISTS "claimed_at" timestamp with time zone;
ALTER TABLE "automation_waits" ADD COLUMN IF NOT EXISTS "attempts" integer DEFAULT 0 NOT NULL;
CREATE TABLE IF NOT EXISTS "automation_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "automation_id" uuid NOT NULL REFERENCES "base_automations"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "name" text NOT NULL,
  "trigger" jsonb NOT NULL,
  "actions" jsonb NOT NULL,
  "is_enabled" boolean NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "automation_versions_one" ON "automation_versions" ("automation_id","version");
-- Backfill version 1 history for existing automations.
INSERT INTO "automation_versions" ("org_id","automation_id","version","name","trigger","actions","is_enabled","created_by","created_at")
SELECT "org_id","id","version","name","trigger","actions","is_enabled","created_by","updated_at" FROM "base_automations"
ON CONFLICT DO NOTHING;
