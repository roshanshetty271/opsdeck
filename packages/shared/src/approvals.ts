import { z } from "zod";
import { ApprovalId, ChatId, TaskId, Timestamp } from "./ids";
import { machine } from "./machine";
import { Role } from "./roles";

export const ApprovalStatus = z.enum(["pending", "approved", "rejected", "invalidated", "executed"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatus>;

/** An edit while pending adds a revision and stays pending; an edit after approval re-opens it. */
export const approvalMachine = machine<ApprovalStatus>("approval", {
  pending: ["approved", "rejected", "invalidated"],
  approved: ["executed", "invalidated", "pending"],
  rejected: [],
  invalidated: [],
  executed: [],
});

export const InvalidationReason = z.enum([
  "task_cancelled",
  "task_changed",
  "expired",
  "policy_changed",
  "role_insufficient",
  "verify_failed", // e.g. the quote changed since the approver saw it
  "hash_mismatch",
  "dependency_failed",
  "superseded", // a newer approval replaced it
]);
export type InvalidationReason = z.infer<typeof InvalidationReason>;

/** Revisions are immutable. Revision 1 is the agent's proposal; each edit adds one. */
export const ApprovalRevision = z.object({
  approvalId: ApprovalId,
  revision: z.number().int().positive(),
  payload: z.record(z.string(), z.unknown()), // the tool input exactly as it would run
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  editedBy: z.object({ kind: z.enum(["agent", "user"]), id: z.string() }),
  note: z.string().nullable(),
  createdAt: Timestamp,
});
export type ApprovalRevision = z.infer<typeof ApprovalRevision>;

export const Approval = z.object({
  id: ApprovalId,
  taskId: TaskId,
  chatId: ChatId,
  toolCallId: z.string(),
  tool: z.string(),
  summary: z.string(), // one line for the card: "Submit endorsement on P-1001: +$212/yr"
  status: ApprovalStatus,
  latestRevision: z.number().int().positive(),
  minApproverRole: Role,
  /** Facts shown to the approver that execution re-verifies (e.g. the quote). */
  verify: z.record(z.string(), z.unknown()).nullable(),
  decision: z
    .object({
      by: z.string(),
      at: Timestamp,
      action: z.enum(["approve", "reject"]),
      revision: z.number().int().positive(),
      hash: z.string(),
      reason: z.string().nullable(),
    })
    .nullable(),
  invalidation: z.object({ reason: InvalidationReason, detail: z.string() }).nullable(),
  expiresAt: Timestamp,
  createdAt: Timestamp,
});
export type Approval = z.infer<typeof Approval>;

/** What the UI sends. Approving names the exact revision and hash the person saw. */
export const ApprovalDecision = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve"),
    revision: z.number().int().positive(),
    hash: z.string(),
  }),
  z.object({ action: z.literal("reject"), reason: z.string().min(1) }),
  z.object({
    action: z.literal("edit"),
    baseRevision: z.number().int().positive(), // the revision the editor started from
    payload: z.record(z.string(), z.unknown()),
    note: z.string().optional(),
  }),
]);
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
