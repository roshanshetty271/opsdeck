import { z } from "zod";
import { TaskId, Timestamp } from "./ids";
import { machine } from "./machine";
import { WriteProtection } from "./tools";

/** The write journal (PLAN section 3): recorded before dispatch, settled after. */
export const JournalStatus = z.enum(["dispatching", "succeeded", "failed", "unknown"]);
export type JournalStatus = z.infer<typeof JournalStatus>;

export const journalMachine = machine<JournalStatus>("journal", {
  dispatching: ["succeeded", "failed", "unknown"],
  // unknown -> dispatching only for a safe retry: an idempotent resend, or an authoritative "not found"
  unknown: ["succeeded", "failed", "dispatching"],
  succeeded: [],
  failed: [],
});

export const SettledBy = z.enum(["response", "reconcile", "resend", "person"]);
export type SettledBy = z.infer<typeof SettledBy>;

/** What a reconcile check reports. "not_found" only allows a retry when the check is authoritative. */
export const ReconcileOutcome = z.discriminatedUnion("found", [
  z.object({ found: z.literal(true), evidence: z.string(), data: z.unknown().optional() }),
  z.object({ found: z.literal(false), authoritative: z.boolean(), detail: z.string() }),
]);
export type ReconcileOutcome = z.infer<typeof ReconcileOutcome>;

export const JournalEntry = z.object({
  id: z.number().int(),
  taskId: TaskId,
  toolCallId: z.string(),
  tool: z.string(),
  idempotencyKey: z.string(),
  approvalId: z.string().nullable(),
  revision: z.number().int().nullable(),
  input: z.record(z.string(), z.unknown()),
  protection: WriteProtection,
  status: JournalStatus,
  output: z.unknown().nullable(),
  settledBy: SettledBy.nullable(),
  settledNote: z.string().nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type JournalEntry = z.infer<typeof JournalEntry>;

/** The next step for an unknown write, decided only by its declared protection. */
export function unknownWritePlan(protection: WriteProtection): "resend" | "reconcile" | "ask_person" {
  if (protection === "idempotent") return "resend";
  if (protection === "reconcilable") return "reconcile";
  return "ask_person";
}
