import { z } from "zod";
import { AgentId, CaseId, ChatId, TaskId, Timestamp, type UserId } from "./ids";
import { machine } from "./machine";

export const TaskState = z.enum(["queued", "running", "waiting", "done", "failed", "cancelled"]);
export type TaskState = z.infer<typeof TaskState>;

export const WaitReason = z.enum(["approval", "child", "dependency", "person", "reconcile"]);
export type WaitReason = z.infer<typeof WaitReason>;

/**
 * Task transitions (PLAN section 3).
 * - running -> queued: its lease expired, or it yielded; it resumes from saved state.
 * - running -> cancelled: only at a step boundary, never inside a tool call.
 * - waiting -> failed: what it waited for failed (a dependency failed, a write settled as failed).
 */
export const taskMachine = machine<TaskState>("task", {
  queued: ["running", "waiting", "cancelled"],
  running: ["waiting", "done", "failed", "queued", "cancelled"],
  waiting: ["queued", "cancelled", "failed"],
  done: [],
  failed: [],
  cancelled: [],
});

export const isActive = (s: TaskState) => s === "queued" || s === "running" || s === "waiting";

/** What a task needs to resume after any wait or a restart: never the screen, always this. */
export const SavedState = z.object({
  step: z.number().int().nonnegative(), // last completed step
  record: z.object({ system: z.string(), id: z.string() }).optional(), // e.g. portal policy P-1001
  /** Facts the task must re-verify before a write, e.g. the quote the approver saw. */
  verify: z.record(z.string(), z.unknown()).optional(),
  pendingToolCallId: z.string().optional(),
  notes: z.string().optional(),
});
export type SavedState = z.infer<typeof SavedState>;

export const Task = z.object({
  id: TaskId,
  title: z.string(),
  agentId: AgentId,
  chatId: ChatId,
  caseId: CaseId.nullable(),
  requestedBy: z.object({ kind: z.enum(["user", "agent", "customer", "system"]), id: z.string() }),
  parentId: TaskId.nullable(),
  dependsOn: z.array(TaskId),
  state: TaskState,
  waitReason: WaitReason.nullable(),
  waitingOn: z.string().nullable(), // approval ID, child task ID, or the question asked
  priority: z.number().int(), // higher runs first
  brief: z.string(), // the handoff brief or the request: the task starts from this, not the whole history
  saved: SavedState,
  /** A running task asked to stop; it stops at its next step boundary. */
  cancelRequested: z.boolean(),
  outcome: z.string().nullable(), // e.g. "cancelled after: endorsement submitted (confirmation E-5521)"
  result: z.record(z.string(), z.unknown()).nullable(), // verified result dependents can read
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Task = z.infer<typeof Task>;

/** Who may cancel: the requester, an approver, or an admin (PLAN section 3). */
export function canCancel(task: Pick<Task, "requestedBy">, user: { id: UserId; role: string }) {
  return (
    (task.requestedBy.kind === "user" && task.requestedBy.id === user.id) ||
    user.role === "approver" ||
    user.role === "admin"
  );
}
