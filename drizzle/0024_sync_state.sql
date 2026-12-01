CREATE TABLE IF NOT EXISTS "sync_state" (
  "sync_id" uuid NOT NULL REFERENCES "sync_sources"("id") ON DELETE CASCADE,
  "source_ref" text NOT NULL,
  "values" jsonb NOT NULL,
  PRIMARY KEY ("sync_id","source_ref")
);
