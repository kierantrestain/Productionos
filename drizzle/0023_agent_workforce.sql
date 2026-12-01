ALTER TABLE "base_agents" ADD COLUMN IF NOT EXISTS "department" text;
ALTER TABLE "base_agents" ADD COLUMN IF NOT EXISTS "objective" text;
ALTER TABLE "base_agents" ADD COLUMN IF NOT EXISTS "max_role" text DEFAULT 'editor' NOT NULL;
ALTER TABLE "base_agents" ADD COLUMN IF NOT EXISTS "handoff_to" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "base_agents" ADD COLUMN IF NOT EXISTS "daily_step_budget" integer;
CREATE TABLE IF NOT EXISTS "agent_tasks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "base_id" uuid NOT NULL,
  "agent_id" uuid NOT NULL REFERENCES "base_agents"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "instructions" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "trigger" text DEFAULT 'manual' NOT NULL,
  "priority" integer DEFAULT 0 NOT NULL,
  "run_as" uuid NOT NULL,
  "parent_task_id" uuid,
  "depends_on" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "depth" integer DEFAULT 0 NOT NULL,
  "due_at" timestamp with time zone DEFAULT now() NOT NULL,
  "lease_until" timestamp with time zone,
  "attempts" integer DEFAULT 0 NOT NULL,
  "thread_id" uuid,
  "steps_used" integer DEFAULT 0 NOT NULL,
  "cancel_requested" boolean DEFAULT false NOT NULL,
  "result" text,
  "evidence" jsonb DEFAULT '{"approvals":[],"handoffs":[]}'::jsonb NOT NULL,
  "outcome" text,
  "error" text,
  "dedupe_key" text UNIQUE,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "agent_tasks_due" ON "agent_tasks" ("status","due_at");
CREATE INDEX IF NOT EXISTS "agent_tasks_agent" ON "agent_tasks" ("agent_id","created_at");
CREATE TABLE IF NOT EXISTS "agent_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "agent_id" uuid NOT NULL REFERENCES "base_agents"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "instructions" text DEFAULT '' NOT NULL,
  "schedule" jsonb NOT NULL,
  "run_as" uuid NOT NULL,
  "is_enabled" boolean DEFAULT true NOT NULL,
  "last_period" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "agent_knowledge" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "agent_id" uuid,
  "kind" text NOT NULL,
  "content" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "source_task_id" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "retired_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "agent_knowledge_agent" ON "agent_knowledge" ("org_id","agent_id","status");
CREATE TABLE IF NOT EXISTS "workspace_assistant_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "thread_id" uuid NOT NULL,
  "role" text NOT NULL,
  "content" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "workspace_assistant_thread" ON "workspace_assistant_messages" ("thread_id","created_at");
