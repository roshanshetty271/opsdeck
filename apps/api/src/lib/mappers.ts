import type { Approval, ApprovalRevision, Case, Chat, JournalEntry, Message, Task } from "@opsdeck/shared";
import type * as s from "../db/schema";

type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];
const isoOf = (v: string | null) => (v ? new Date(v).toISOString() : null);

export const toTask = (r: Row<typeof s.tasks>): Task => ({
  id: r.id,
  title: r.title,
  agentId: r.agentId,
  chatId: r.chatId,
  caseId: r.caseId,
  requestedBy: r.requestedBy as Task["requestedBy"],
  parentId: r.parentId,
  dependsOn: r.dependsOn,
  state: r.state as Task["state"],
  waitReason: r.waitReason as Task["waitReason"],
  waitingOn: r.waitingOn,
  priority: r.priority,
  brief: r.brief,
  saved: r.saved as Task["saved"],
  cancelRequested: r.cancelRequested,
  outcome: r.outcome,
  result: r.result as Task["result"],
  createdAt: isoOf(r.createdAt)!,
  updatedAt: isoOf(r.updatedAt)!,
});

export const toApproval = (r: Row<typeof s.approvals>): Approval => ({
  id: r.id,
  taskId: r.taskId,
  chatId: r.chatId,
  toolCallId: r.toolCallId,
  tool: r.tool,
  summary: r.summary,
  status: r.status as Approval["status"],
  latestRevision: r.latestRevision,
  minApproverRole: r.minApproverRole as Approval["minApproverRole"],
  verify: r.verify as Approval["verify"],
  decision: r.decision as Approval["decision"],
  invalidation: r.invalidation as Approval["invalidation"],
  expiresAt: isoOf(r.expiresAt)!,
  createdAt: isoOf(r.createdAt)!,
});

export const toRevision = (r: Row<typeof s.approvalRevisions>): ApprovalRevision => ({
  approvalId: r.approvalId,
  revision: r.revision,
  payload: r.payload as Record<string, unknown>,
  hash: r.hash,
  editedBy: r.editedBy as ApprovalRevision["editedBy"],
  note: r.note,
  createdAt: isoOf(r.createdAt)!,
});

export const toJournal = (r: Row<typeof s.toolExecutions>): JournalEntry => ({
  id: r.id,
  taskId: r.taskId,
  toolCallId: r.toolCallId,
  tool: r.tool,
  idempotencyKey: r.idempotencyKey,
  approvalId: r.approvalId,
  revision: r.revision,
  input: r.input as Record<string, unknown>,
  protection: r.protection as JournalEntry["protection"],
  status: r.status as JournalEntry["status"],
  output: r.output ?? null,
  settledBy: r.settledBy as JournalEntry["settledBy"],
  settledNote: r.settledNote,
  createdAt: isoOf(r.createdAt)!,
  updatedAt: isoOf(r.updatedAt)!,
});

export const toCase = (r: Row<typeof s.cases>): Case => ({
  id: r.id,
  title: r.title,
  contact: r.contact as Case["contact"],
  status: r.status as Case["status"],
  chatId: r.chatId,
  ownerAgentId: r.ownerAgentId,
  priority: r.priority,
  deadline: isoOf(r.deadline),
  createdAt: isoOf(r.createdAt)!,
  closedAt: isoOf(r.closedAt),
});

export const toMessage = (r: Row<typeof s.messages>): Message => ({
  id: r.id,
  chatId: r.chatId,
  author: r.author as Message["author"],
  channel: r.channel as Message["channel"],
  direction: r.direction as Message["direction"],
  taskId: r.taskId,
  replyTo: r.replyTo,
  mentions: r.mentions,
  parts: r.parts as Message["parts"],
  folded: r.folded,
  createdAt: isoOf(r.createdAt)!,
});

export const toChat = (r: Row<typeof s.chats>, members: Row<typeof s.chatMembers>[]): Chat => ({
  id: r.id,
  kind: r.kind as Chat["kind"],
  title: r.title,
  caseId: r.caseId,
  members: members.map((m) => ({ kind: m.kind as "agent" | "user", id: m.memberId })),
  createdAt: isoOf(r.createdAt)!,
});
