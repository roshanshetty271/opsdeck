import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });
const createdAt = () => ts("created_at").notNull().defaultNow();

/** Stable display IDs (T-12, C-7, A-3) come from these sequences. */
export const taskSeq = pgSequence("task_seq");
export const caseSeq = pgSequence("case_seq");
export const approvalSeq = pgSequence("approval_seq");

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  role: text("role").notNull(), // viewer | operator | approver | admin
  avatar: text("avatar"),
});

export const agents = pgTable("agents", {
  id: text("id").primaryKey(),
  role: text("role").notNull(),
  name: text("name").notNull(),
  job: text("job").notNull(),
  avatar: text("avatar").notNull(),
  color: text("color").notNull(),
  instructions: text("instructions").notNull(),
  tools: jsonb("tools").$type<string[]>().notNull(),
  handoffTargets: jsonb("handoff_targets").$type<string[]>().notNull(),
  capacity: integer("capacity").notNull().default(1),
  model: text("model"),
  pinned: boolean("pinned").notNull().default(false),
  agui: jsonb("agui"),
});

export const integrations = pgTable("integrations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  builtin: boolean("builtin").notNull().default(false),
  health: text("health").notNull().default("unknown"),
  lastSync: ts("last_sync"),
  toolCount: integer("tool_count").notNull().default(0),
});

export const toolPolicies = pgTable("tool_policies", {
  tool: text("tool").primaryKey(),
  server: text("server").notNull(),
  description: text("description").notNull().default(""),
  inputSchema: jsonb("input_schema").notNull().default({}),
  declared: jsonb("declared"),
  reviewStatus: text("review_status").notNull(),
  risk: text("risk").notNull(),
  mode: text("mode").notNull(),
  conditions: jsonb("conditions").notNull().default([]),
  minApproverRole: text("min_approver_role").notNull().default("approver"),
  protection: text("protection"),
});

export const cases = pgTable(
  "cases",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    contact: jsonb("contact").notNull(),
    status: text("status").notNull(),
    chatId: text("chat_id").notNull(),
    ownerAgentId: text("owner_agent_id").notNull(),
    priority: integer("priority").notNull().default(0),
    deadline: ts("deadline"),
    createdAt: createdAt(),
    closedAt: ts("closed_at"),
  },
  (t) => [index("cases_status_idx").on(t.status)],
);

export const inboundMessages = pgTable(
  "inbound_messages",
  {
    id: serial("id").primaryKey(),
    channel: text("channel").notNull(),
    sourceId: text("source_id").notNull(),
    fromAddress: text("from_address").notNull(),
    toAddress: text("to_address"),
    subject: text("subject"),
    body: text("body").notNull(),
    inReplyTo: text("in_reply_to"),
    references: jsonb("references").$type<string[]>().notNull().default([]),
    classification: text("classification"), // needs_action | no_action | unlinked
    caseId: text("case_id"),
    messageId: text("message_id"),
    raw: jsonb("raw"),
    receivedAt: ts("received_at").notNull(),
    createdAt: createdAt(),
  },
  // A webhook retry changes nothing.
  (t) => [uniqueIndex("inbound_channel_source_uq").on(t.channel, t.sourceId)],
);

export const chats = pgTable("chats", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(), // direct | group
  title: text("title").notNull(),
  caseId: text("case_id"),
  createdAt: createdAt(),
});

export const chatMembers = pgTable(
  "chat_members",
  {
    chatId: text("chat_id").notNull(),
    kind: text("kind").notNull(), // agent | user
    memberId: text("member_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.kind, t.memberId] })],
);

export const messages = pgTable(
  "messages",
  {
    id: text("id").primaryKey(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    chatId: text("chat_id").notNull(),
    author: jsonb("author").notNull(),
    channel: text("channel").notNull(),
    direction: text("direction").notNull(), // set by the server only
    taskId: text("task_id"),
    replyTo: text("reply_to"),
    mentions: jsonb("mentions").$type<string[]>().notNull().default([]),
    parts: jsonb("parts").notNull(),
    folded: boolean("folded").notNull().default(false),
    /** For model history: which agent's conversation this belongs to, and its role there. */
    modelRole: text("model_role"), // user | assistant | tool | null (display only)
    createdAt: createdAt(),
  },
  (t) => [index("messages_chat_idx").on(t.chatId, t.seq), index("messages_task_idx").on(t.taskId)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    num: integer("num").notNull(),
    title: text("title").notNull(),
    agentId: text("agent_id").notNull(),
    chatId: text("chat_id").notNull(),
    caseId: text("case_id"),
    requestedBy: jsonb("requested_by").notNull(),
    parentId: text("parent_id"),
    dependsOn: jsonb("depends_on").$type<string[]>().notNull().default([]),
    state: text("state").notNull(),
    waitReason: text("wait_reason"),
    waitingOn: text("waiting_on"),
    priority: integer("priority").notNull().default(0),
    brief: text("brief").notNull(),
    saved: jsonb("saved").notNull(),
    pendingChange: text("pending_change"),
    cancelRequested: boolean("cancel_requested").notNull().default(false),
    resuming: boolean("resuming").notNull().default(false), // resuming tasks go first in their chat
    outcome: text("outcome"),
    result: jsonb("result"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("tasks_state_idx").on(t.state), index("tasks_chat_idx").on(t.chatId)],
);

/** Agent-slot and chat-turn leases, claimed both-or-neither in one transaction. */
export const leases = pgTable(
  "leases",
  {
    kind: text("kind").notNull(), // agent_slot | chat_turn
    resource: text("resource").notNull(),
    slot: integer("slot").notNull(),
    taskId: text("task_id").notNull(),
    worker: text("worker").notNull(),
    heartbeatAt: ts("heartbeat_at").notNull(),
    expiresAt: ts("expires_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.resource, t.slot] }), index("leases_task_idx").on(t.taskId)],
);

export const runs = pgTable("runs", {
  id: serial("id").primaryKey(),
  taskId: text("task_id"),
  purpose: text("purpose").notNull(), // task | routing | classify
  model: text("model").notNull(),
  steps: integer("steps").notNull().default(0),
  inputTokens: integer("input_tokens").notNull().default(0),
  cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costUsd: real("cost_usd").notNull().default(0),
  retries: integer("retries").notNull().default(0),
  status: text("status").notNull().default("running"),
  createdAt: createdAt(),
  finishedAt: ts("finished_at"),
});

/** The UI's event stream. A reconnecting client replays everything after its last seq. */
export const runEvents = pgTable("run_events", {
  seq: bigserial("seq", { mode: "number" }).primaryKey(),
  type: text("type").notNull(),
  payload: jsonb("payload").notNull(),
  createdAt: createdAt(),
});

/** The write journal: one row per write, recorded before dispatch. */
export const toolExecutions = pgTable(
  "tool_executions",
  {
    id: serial("id").primaryKey(),
    taskId: text("task_id").notNull(),
    toolCallId: text("tool_call_id").notNull(),
    tool: text("tool").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    approvalId: text("approval_id"),
    revision: integer("revision"),
    input: jsonb("input").notNull(),
    protection: text("protection").notNull(),
    status: text("status").notNull(), // dispatching | succeeded | failed | unknown
    output: jsonb("output"),
    settledBy: text("settled_by"),
    settledNote: text("settled_note"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tool_exec_key_uq").on(t.idempotencyKey), index("tool_exec_status_idx").on(t.status)],
);

export const approvals = pgTable(
  "approvals",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull(),
    chatId: text("chat_id").notNull(),
    toolCallId: text("tool_call_id").notNull(),
    tool: text("tool").notNull(),
    summary: text("summary").notNull(),
    status: text("status").notNull(),
    latestRevision: integer("latest_revision").notNull(),
    minApproverRole: text("min_approver_role").notNull(),
    verify: jsonb("verify"),
    decision: jsonb("decision"),
    invalidation: jsonb("invalidation"),
    expiresAt: ts("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("approvals_task_idx").on(t.taskId), index("approvals_status_idx").on(t.status)],
);

export const approvalRevisions = pgTable(
  "approval_revisions",
  {
    approvalId: text("approval_id").notNull(),
    revision: integer("revision").notNull(),
    payload: jsonb("payload").notNull(),
    hash: text("hash").notNull(),
    editedBy: jsonb("edited_by").notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.approvalId, t.revision] })],
);

/** Append-only and hash-chained; a trigger (migration 0001) blocks updates and deletes. */
export const auditLog = pgTable("audit_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  at: ts("at").notNull().defaultNow(),
  actor: jsonb("actor").notNull(), // { kind: user|agent|system, id }
  action: text("action").notNull(),
  tool: text("tool"),
  taskId: text("task_id"),
  detail: jsonb("detail").notNull(),
  prevHash: text("prev_hash").notNull(),
  hash: text("hash").notNull(),
});

/** Questions waiting on a person: which case, did this go through, an agent's question. */
export const needsYou = pgTable("needs_you", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  payload: jsonb("payload").notNull(),
  resolved: boolean("resolved").notNull().default(false),
  resolution: jsonb("resolution"),
  createdAt: createdAt(),
});

export const calls = pgTable("calls", {
  id: text("id").primaryKey(),
  channel: text("channel").notNull(), // browser | phone
  direction: text("direction").notNull(),
  party: text("party").notNull(),
  line: integer("line"),
  status: text("status").notNull(), // ringing | active | voicemail | ended
  transcript: jsonb("transcript").notNull().default([]),
  disclosures: jsonb("disclosures").notNull().default([]),
  voicemail: text("voicemail"),
  caseId: text("case_id"),
  createdAt: createdAt(),
  endedAt: ts("ended_at"),
});

export const receipts = pgTable("receipts", {
  id: text("id").primaryKey(),
  caseId: text("case_id"),
  body: jsonb("body").notNull(),
  createdAt: createdAt(),
});

export const memories = pgTable(
  "memories",
  {
    id: serial("id").primaryKey(),
    customerId: text("customer_id").notNull(),
    fact: text("fact").notNull(),
    source: text("source").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("memories_customer_idx").on(t.customerId)],
);
