CREATE TABLE IF NOT EXISTS "architect_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "status" text DEFAULT 'running' NOT NULL,
  "app_id" uuid,
  "base_id" uuid,
  "request" text,
  "plan" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "journal" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "acceptance" jsonb,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "architect_runs_org" ON "architect_runs" ("org_id","created_at");
CREATE INDEX IF NOT EXISTS "architect_runs_status" ON "architect_runs" ("status","heartbeat_at");
