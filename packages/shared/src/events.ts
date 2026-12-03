import { z } from "zod";
import { Agent, AgentStatus } from "./agents";
import { Approval, ApprovalRevision } from "./approvals";
import { Case } from "./cases";
import { Chat } from "./chats";
import { Timestamp } from "./ids";
import { JournalEntry } from "./journal";
import { Message } from "./messages";
import { NeedsYouItem } from "./needs-you";
import { Receipt } from "./receipts";
import { Task } from "./tasks";

/**
 * The event stream the UI renders, sent over SSE. Every event carries a global sequence number,
 * so a client that reconnects asks for everything after the last one it saw and replays it.
 */
const base = { seq: z.number().int().nonnegative(), at: Timestamp };

export const RunEvent = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("chat.upserted"), chat: Chat }),
  /** An agent was added or its profile, tools or AG-UI check changed. */
  z.object({ ...base, type: z.literal("agent.upserted"), agent: Agent }),
  z.object({ ...base, type: z.literal("message.created"), message: Message }),
  /** Streaming text for a message being written; the final text arrives as message.created. */
  z.object({
    ...base,
    type: z.literal("message.delta"),
    chatId: z.string(),
    draftId: z.string(),
    agentId: z.string(),
    text: z.string(),
  }),
  z.object({ ...base, type: z.literal("task.upserted"), task: Task }),
  z.object({
    ...base,
    type: z.literal("approval.upserted"),
    approval: Approval,
    revisions: z.array(ApprovalRevision),
  }),
  z.object({ ...base, type: z.literal("journal.upserted"), entry: JournalEntry }),
  z.object({ ...base, type: z.literal("case.upserted"), case: Case }),
  z.object({
    ...base,
    type: z.literal("agent.status"),
    agentId: z.string(),
    status: AgentStatus,
    taskId: z.string().nullable(),
    label: z.string(), // one word or two: "Browsing", "On a call", "Waiting"
  }),
  z.object({
    ...base,
    type: z.literal("screen.updated"), // the working agent's screen
    agentId: z.string(),
    taskId: z.string().nullable(),
    screen: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("browser"), url: z.string(), screenshot: z.string(), caption: z.string() }),
      z.object({
        kind: z.literal("call"),
        callId: z.string(),
        party: z.string(),
        transcript: z.array(z.object({ who: z.string(), text: z.string() })),
      }),
      z.object({ kind: z.literal("activity"), lines: z.array(z.string()) }),
      z.object({ kind: z.literal("idle") }),
    ]),
  }),
  z.object({ ...base, type: z.literal("needs_you.updated"), items: z.array(NeedsYouItem) }),
  z.object({ ...base, type: z.literal("receipt.created"), receipt: Receipt }),
  z.object({
    ...base,
    type: z.literal("run.usage"),
    taskId: z.string(),
    model: z.string(),
    inputTokens: z.number().int(),
    cachedInputTokens: z.number().int(),
    outputTokens: z.number().int(),
    costUsd: z.number(),
  }),
]);
export type RunEvent = z.infer<typeof RunEvent>;
export type RunEventType = RunEvent["type"];
