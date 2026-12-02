import { z } from "zod";
import { ChatId, TaskId, Timestamp } from "./ids";
import { ToolResult } from "./tools";

export const Channel = z.enum(["chat", "email", "text", "call", "portal"]);
export type Channel = z.infer<typeof Channel>;

/** Set by the server, never by the model (harness rule 11). */
export const Direction = z.enum(["from_customer", "to_customer", "internal"]);
export type Direction = z.infer<typeof Direction>;

/** Where a message came from decides its direction; nothing else can. */
export const MessageOrigin = z.enum(["ingest", "send_tool", "agent", "user", "system"]);
export type MessageOrigin = z.infer<typeof MessageOrigin>;

export function directionFor(origin: MessageOrigin): Direction {
  if (origin === "ingest") return "from_customer";
  if (origin === "send_tool") return "to_customer";
  return "internal";
}

export const Author = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent"), id: z.string() }),
  z.object({ kind: z.literal("user"), id: z.string() }),
  z.object({ kind: z.literal("customer"), id: z.string(), name: z.string() }),
  z.object({ kind: z.literal("system") }),
]);
export type Author = z.infer<typeof Author>;

export const ToolCall = z.object({
  id: z.string(),
  name: z.string(),
  arguments: z.string(), // raw JSON text exactly as the model produced it
});
export type ToolCall = z.infer<typeof ToolCall>;

/** Message parts. History is stored provider-neutral and append-only (harness rule 7). */
export const MessagePart = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("tool_calls"), calls: z.array(ToolCall) }),
  z.object({ type: z.literal("tool_result"), result: ToolResult }),
  /** Provider reasoning data, kept exactly as received and sent back where required. */
  z.object({ type: z.literal("reasoning"), provider: z.string(), data: z.unknown() }),
  z.object({ type: z.literal("task_card"), taskId: TaskId }),
  z.object({ type: z.literal("approval_card"), approvalId: z.string() }),
  z.object({ type: z.literal("handoff"), to: z.string(), taskId: TaskId, brief: z.string() }),
  z.object({ type: z.literal("receipt"), receiptId: z.string() }),
  z.object({ type: z.literal("screenshot"), url: z.string(), caption: z.string() }),
  z.object({
    type: z.literal("delivery"), // an email, text or call shown in the chat
    channel: Channel,
    to: z.string(),
    subject: z.string().optional(),
    body: z.string(),
    externalId: z.string().optional(),
  }),
  z.object({
    type: z.literal("question"),
    questionId: z.string(),
    text: z.string(),
    options: z.array(z.string()),
  }),
]);
export type MessagePart = z.infer<typeof MessagePart>;

export const Message = z.object({
  id: z.string(),
  chatId: ChatId,
  author: Author,
  channel: Channel,
  direction: Direction,
  taskId: TaskId.nullable(),
  replyTo: z.string().nullable(), // replying to a message picks who answers
  mentions: z.array(z.string()), // agent or user IDs
  parts: z.array(MessagePart).min(1),
  /** Internal steps are folded by default so the chat stays readable. */
  folded: z.boolean(),
  createdAt: Timestamp,
});
export type Message = z.infer<typeof Message>;

export const PostMessage = z.object({
  text: z.string().min(1).max(8000),
  replyTo: z.string().optional(),
  mentions: z.array(z.string()).default([]),
});
export type PostMessage = z.infer<typeof PostMessage>;
