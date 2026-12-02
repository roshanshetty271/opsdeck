import { z } from "zod";

/** Stable, human-readable IDs shown in chats ("T-12") and used as primary keys. */
const prefixed = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}-\\d+$`), `expected an ID like ${prefix}-12`);

export const TaskId = prefixed("T");
export const CaseId = prefixed("C");
export const ApprovalId = prefixed("A");
export const ChatId = z.string().min(1);
export const AgentId = z.string().regex(/^[a-z][a-z0-9-]*$/, "agent IDs are lowercase slugs");
export const UserId = z.string().min(1);
export const ToolCallId = z.string().min(1);

export type TaskId = z.infer<typeof TaskId>;
export type CaseId = z.infer<typeof CaseId>;
export type ApprovalId = z.infer<typeof ApprovalId>;
export type ChatId = z.infer<typeof ChatId>;
export type AgentId = z.infer<typeof AgentId>;
export type UserId = z.infer<typeof UserId>;
export type ToolCallId = z.infer<typeof ToolCallId>;

export const Timestamp = z.iso.datetime({ offset: true });
export type Timestamp = z.infer<typeof Timestamp>;

export const formatId = (prefix: "T" | "C" | "A", n: number) => `${prefix}-${n}`;
