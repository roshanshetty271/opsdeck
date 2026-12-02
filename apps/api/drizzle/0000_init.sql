CREATE SEQUENCE "public"."approval_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."case_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."task_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "agents" (
	"id" text PRIMARY KEY NOT NULL,
	"role" text NOT NULL,
	"name" text NOT NULL,
	"job" text NOT NULL,
	"avatar" text NOT NULL,
	"color" text NOT NULL,
	"instructions" text NOT NULL,
	"tools" jsonb NOT NULL,
	"handoff_targets" jsonb NOT NULL,
	"capacity" integer DEFAULT 1 NOT NULL,
	"model" text,
	"pinned" boolean DEFAULT false NOT NULL,
	"agui" jsonb
);
--> statement-breakpoint
CREATE TABLE "approval_revisions" (
	"approval_id" text NOT NULL,
	"revision" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"hash" text NOT NULL,
	"edited_by" jsonb NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_revisions_approval_id_revision_pk" PRIMARY KEY("approval_id","revision")
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"chat_id" text NOT NULL,
	"tool_call_id" text NOT NULL,
	"tool" text NOT NULL,
	"summary" text NOT NULL,
	"status" text NOT NULL,
	"latest_revision" integer NOT NULL,
	"min_approver_role" text NOT NULL,
	"verify" jsonb,
	"decision" jsonb,
	"invalidation" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" jsonb NOT NULL,
	"action" text NOT NULL,
	"tool" text,
	"task_id" text,
	"detail" jsonb NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calls" (
	"id" text PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	"direction" text NOT NULL,
	"party" text NOT NULL,
	"line" integer,
	"status" text NOT NULL,
	"transcript" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"disclosures" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"voicemail" text,
	"case_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "cases" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"contact" jsonb NOT NULL,
	"status" text NOT NULL,
	"chat_id" text NOT NULL,
	"owner_agent_id" text NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"deadline" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "chat_members" (
	"chat_id" text NOT NULL,
	"kind" text NOT NULL,
	"member_id" text NOT NULL,
	CONSTRAINT "chat_members_chat_id_kind_member_id_pk" PRIMARY KEY("chat_id","kind","member_id")
);
--> statement-breakpoint
CREATE TABLE "chats" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"case_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbound_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	"source_id" text NOT NULL,
	"from_address" text NOT NULL,
	"to_address" text,
	"subject" text,
	"body" text NOT NULL,
	"in_reply_to" text,
	"references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"classification" text,
	"case_id" text,
	"message_id" text,
	"raw" jsonb,
	"received_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integrations" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"builtin" boolean DEFAULT false NOT NULL,
	"health" text DEFAULT 'unknown' NOT NULL,
	"last_sync" timestamp with time zone,
	"tool_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leases" (
	"kind" text NOT NULL,
	"resource" text NOT NULL,
	"slot" integer NOT NULL,
	"task_id" text NOT NULL,
	"worker" text NOT NULL,
	"heartbeat_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "leases_kind_resource_slot_pk" PRIMARY KEY("kind","resource","slot")
);
--> statement-breakpoint
CREATE TABLE "memories" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"fact" text NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigserial NOT NULL,
	"chat_id" text NOT NULL,
	"author" jsonb NOT NULL,
	"channel" text NOT NULL,
	"direction" text NOT NULL,
	"task_id" text,
	"reply_to" text,
	"mentions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"parts" jsonb NOT NULL,
	"folded" boolean DEFAULT false NOT NULL,
	"model_role" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "needs_you" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"resolution" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"case_id" text,
	"body" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_events" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"task_id" text,
	"purpose" text NOT NULL,
	"model" text NOT NULL,
	"steps" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" real DEFAULT 0 NOT NULL,
	"retries" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"num" integer NOT NULL,
	"title" text NOT NULL,
	"agent_id" text NOT NULL,
	"chat_id" text NOT NULL,
	"case_id" text,
	"requested_by" jsonb NOT NULL,
	"parent_id" text,
	"depends_on" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"state" text NOT NULL,
	"wait_reason" text,
	"waiting_on" text,
	"priority" integer DEFAULT 0 NOT NULL,
	"brief" text NOT NULL,
	"saved" jsonb NOT NULL,
	"pending_change" text,
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"resuming" boolean DEFAULT false NOT NULL,
	"outcome" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_executions" (
	"id" serial PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"tool_call_id" text NOT NULL,
	"tool" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"approval_id" text,
	"revision" integer,
	"input" jsonb NOT NULL,
	"protection" text NOT NULL,
	"status" text NOT NULL,
	"output" jsonb,
	"settled_by" text,
	"settled_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_policies" (
	"tool" text PRIMARY KEY NOT NULL,
	"server" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"input_schema" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"declared" jsonb,
	"review_status" text NOT NULL,
	"risk" text NOT NULL,
	"mode" text NOT NULL,
	"conditions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"min_approver_role" text DEFAULT 'approver' NOT NULL,
	"protection" text
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"avatar" text
);
--> statement-breakpoint
CREATE INDEX "approvals_task_idx" ON "approvals" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "approvals_status_idx" ON "approvals" USING btree ("status");--> statement-breakpoint
CREATE INDEX "cases_status_idx" ON "cases" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_channel_source_uq" ON "inbound_messages" USING btree ("channel","source_id");--> statement-breakpoint
CREATE INDEX "leases_task_idx" ON "leases" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "memories_customer_idx" ON "memories" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "messages_chat_idx" ON "messages" USING btree ("chat_id","seq");--> statement-breakpoint
CREATE INDEX "messages_task_idx" ON "messages" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "tasks_state_idx" ON "tasks" USING btree ("state");--> statement-breakpoint
CREATE INDEX "tasks_chat_idx" ON "tasks" USING btree ("chat_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_exec_key_uq" ON "tool_executions" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "tool_exec_status_idx" ON "tool_executions" USING btree ("status");