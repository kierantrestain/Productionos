CREATE TABLE IF NOT EXISTS "record_shares" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL,
  "record_id" uuid NOT NULL REFERENCES "base_records"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" text DEFAULT 'reader' NOT NULL,
  "shared_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "record_shares_one" ON "record_shares" ("record_id","user_id");
CREATE INDEX IF NOT EXISTS "record_shares_user" ON "record_shares" ("user_id");
CREATE INDEX IF NOT EXISTS "base_records_created_by" ON "base_records" ("table_id","created_by");
