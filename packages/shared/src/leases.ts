import { z } from "zod";
import { TaskId, Timestamp } from "./ids";

/**
 * A running task holds two leases, claimed together in one transaction or not at all:
 * a slot on its agent (capacity 1 by default; Portal's browsers, Phone's lines) and its chat's turn.
 */
export const LeaseKind = z.enum(["agent_slot", "chat_turn"]);
export type LeaseKind = z.infer<typeof LeaseKind>;

export const Lease = z.object({
  kind: LeaseKind,
  resource: z.string(), // agent ID or chat ID
  slot: z.number().int().nonnegative(), // 0..capacity-1; always 0 for chat turns
  taskId: TaskId,
  heartbeatAt: Timestamp,
  expiresAt: Timestamp,
});
export type Lease = z.infer<typeof Lease>;

export const LEASE_TTL_MS = 30_000;
export const HEARTBEAT_EVERY_MS = 10_000;
