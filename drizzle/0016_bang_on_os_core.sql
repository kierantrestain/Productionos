-- Bang On OS core: retire the embedded Production Suite schema WITHOUT deleting data, and add
-- hosted identity (email verification, password reset, platform admins, tenant-local suspension,
-- durable rate limits, scoped API/MCP tokens).

-- 1. Archive legacy Production Suite tables into their own schema. Data, constraints, indexes and
--    triggers move with each table; nothing is dropped. The standalone Production Suite app uses its
--    own repository and database and is not affected.
CREATE SCHEMA IF NOT EXISTS legacy_production;
COMMENT ON SCHEMA legacy_production IS 'Archived embedded Production Suite tables (retired in Bang On OS 1.0). Read-only history; not used by the application.';
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'business_units','legal_entities','strategic_initiatives','risks','kpis','decisions','meetings','territories',
    'companies','people','availability_blocks','ip_projects','development_materials','creative_reviews','packaging_items',
    'greenlight_gates','approval_requests','approval_decisions','productions','production_members','seasons','episodes',
    'locations','resources','resource_checkouts','scenes','scene_people','scene_resources','shots','takes','shoot_days',
    'schedule_blocks','day_calls','resource_bookings','location_bookings','transport_bookings','catering_orders',
    'call_sheets','engagements','contracts','contract_obligations','release_forms','budgets','budget_lines',
    'purchase_orders','expenses','funding_sources','media_assets','post_tasks','edit_versions','review_comments',
    'deliverables','releases','rights_entries','licence_windows','sales_opportunities','sponsor_deals',
    'commercial_deliverables','tasks','sops','saved_views','attachments','comments','custom_field_defs',
    'custom_field_values','production_templates']
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('ALTER TABLE public.%I SET SCHEMA legacy_production', t);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 2. Identity.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamp with time zone;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_platform_admin" boolean DEFAULT false NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "password_changed_at" timestamp with time zone;
-- Accounts that existed before hosted registration were created by an administrator: treat as verified.
UPDATE "users" SET "email_verified_at" = "created_at" WHERE "email_verified_at" IS NULL;

ALTER TABLE "memberships" ALTER COLUMN "role" SET DEFAULT 'member';
ALTER TABLE "memberships" ADD COLUMN IF NOT EXISTS "disabled_at" timestamp with time zone;
-- Users that were globally disabled by a tenant admin become suspended in their organisations instead.
UPDATE "memberships" m SET "disabled_at" = u."disabled_at" FROM "users" u WHERE u."id" = m."user_id" AND u."disabled_at" IS NOT NULL AND m."disabled_at" IS NULL;
UPDATE "users" SET "disabled_at" = NULL WHERE "disabled_at" IS NOT NULL AND "is_platform_admin" = false;

ALTER TABLE "invites" ALTER COLUMN "role" SET DEFAULT 'member';
ALTER TABLE "invites" ADD COLUMN IF NOT EXISTS "accepted_by" uuid;
ALTER TABLE "invites" ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone;
UPDATE "invites" SET "platform_role" = 'editor' WHERE "platform_role" IS NULL;

ALTER TABLE "api_tokens" ADD COLUMN IF NOT EXISTS "max_role" text DEFAULT 'reader' NOT NULL;
ALTER TABLE "api_tokens" ADD COLUMN IF NOT EXISTS "base_ids" jsonb;
ALTER TABLE "api_tokens" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'api' NOT NULL;
ALTER TABLE "api_tokens" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
-- Legacy production-integration tokens (SWDR / Mimic OS scopes) have no meaning without the suite: revoke.
UPDATE "api_tokens" SET "revoked_at" = now() WHERE "revoked_at" IS NULL AND "scopes" ?| ARRAY['productions:read','schedule:read','status:read','scripts:write'];

CREATE TABLE IF NOT EXISTS "auth_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "email" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "auth_tokens_user" ON "auth_tokens" ("user_id","kind");

CREATE TABLE IF NOT EXISTS "rate_limits" (
  "key" text NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "count" integer DEFAULT 0 NOT NULL,
  PRIMARY KEY ("key","window_start")
);

CREATE TABLE IF NOT EXISTS "system_mail" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid,
  "to_address" text NOT NULL,
  "kind" text NOT NULL,
  "subject" text NOT NULL,
  "body" text,
  "status" text NOT NULL,
  "provider_message_id" text,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "system_mail_to" ON "system_mail" ("to_address","created_at");
