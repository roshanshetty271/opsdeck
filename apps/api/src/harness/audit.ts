import { canonicalJson, sha256Hex } from "@opsdeck/shared";
import { asc, desc, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { auditLog } from "../db/schema";

export type Actor = { kind: "user" | "agent" | "system"; id?: string };

export interface AuditEntry {
  actor: Actor;
  action: string;
  tool?: string | null;
  taskId?: string | null;
  detail: Record<string, unknown>;
}

const GENESIS = "0".repeat(64);
const rowHash = (prev: string, at: string, e: AuditEntry) =>
  sha256Hex(
    canonicalJson({
      prev,
      at,
      actor: e.actor,
      action: e.action,
      tool: e.tool ?? null,
      taskId: e.taskId ?? null,
      detail: e.detail,
    }),
  );

/**
 * Append-only and hash-chained (harness rule 8). The advisory lock serializes writers so the
 * chain never forks; the database trigger blocks updates and deletes.
 */
export async function audit(tx: DbOrTx, e: AuditEntry, atMs: number) {
  await tx.execute(sql`select pg_advisory_xact_lock(424242)`);
  const [last] = await tx.select({ hash: auditLog.hash }).from(auditLog).orderBy(desc(auditLog.id)).limit(1);
  const prev = last?.hash ?? GENESIS;
  const at = new Date(atMs).toISOString();
  const hash = await rowHash(prev, at, e);
  await tx
    .insert(auditLog)
    .values({
      at,
      actor: e.actor,
      action: e.action,
      tool: e.tool ?? null,
      taskId: e.taskId ?? null,
      detail: e.detail,
      prevHash: prev,
      hash,
    });
}

/** Re-computes the chain; returns the first broken row's ID, or null if intact. */
export async function verifyAuditChain(db: DbOrTx): Promise<number | null> {
  const rows = await db.select().from(auditLog).orderBy(asc(auditLog.id));
  let prev = GENESIS;
  for (const r of rows) {
    const at = new Date(r.at).toISOString();
    const expect = await rowHash(prev, at, {
      actor: r.actor as Actor,
      action: r.action,
      tool: r.tool,
      taskId: r.taskId,
      detail: r.detail as Record<string, unknown>,
    });
    if (r.prevHash !== prev || r.hash !== expect) return r.id;
    prev = r.hash;
  }
  return null;
}
