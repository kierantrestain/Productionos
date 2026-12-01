-- Reporting Studio: scheduled report deliveries and in-app notifications. Additive only.
CREATE TABLE IF NOT EXISTS "report_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "base_id" uuid NOT NULL REFERENCES "bases"("id") ON DELETE CASCADE,
  "interface_id" uuid NOT NULL REFERENCES "base_interfaces"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "schedule" jsonb NOT NULL,
  "recipients" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_by" uuid NOT NULL,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "last_period" text,
  "last_run_at" timestamptz,
  "last_status" text,
  "last_error" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "report_schedules_base_idx" ON "report_schedules" ("base_id");
CREATE TABLE IF NOT EXISTS "notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL DEFAULT '',
  "href" text,
  "dedupe_key" text,
  "read_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "notifications_user_idx" ON "notifications" ("user_id", "org_id", "created_at" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_dedupe_idx" ON "notifications" ("user_id", "dedupe_key") WHERE "dedupe_key" IS NOT NULL;
