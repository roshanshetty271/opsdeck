import { type JournalStatus, journalMachine, type SettledBy, type WriteProtection } from "@opsdeck/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { toolExecutions } from "../db/schema";
import { audit } from "../harness/audit";
import type { NeedsYou } from "../harness/needs-you";
import type { Scheduler } from "../harness/scheduler";
import { type Clock, iso } from "../lib/clock";
import { toJournal } from "../lib/mappers";
import type { TxCtx, TxRunner } from "../lib/tx";

export type JournalRow = typeof toolExecutions.$inferSelect;

/** The write journal (harness rule 4): recorded before dispatch, settled after, never assumed. */
export class Journal {
  constructor(
    private db: Db,
    private txr: TxRunner,
    private clock: Clock,
    private needsYou: NeedsYou,
    private scheduler: Scheduler,
  ) {}

  /** Record a dispatch. If this key was already journaled, return that row instead. */
  begin(
    e: {
      taskId: string;
      toolCallId: string;
      tool: string;
      key: string;
      input: Record<string, unknown>;
      protection: WriteProtection;
      approvalId: string | null;
      revision: number | null;
    },
    outer?: TxCtx,
  ): Promise<{ row: JournalRow; fresh: boolean }> {
    return this.txr.run(async (c) => {
      const now = iso(this.clock.now());
      const [row] = await c.tx
        .insert(toolExecutions)
        .values({
          taskId: e.taskId,
          toolCallId: e.toolCallId,
          tool: e.tool,
          idempotencyKey: e.key,
          approvalId: e.approvalId,
          revision: e.revision,
          input: e.input,
          protection: e.protection,
          status: "dispatching",
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (row) {
        c.fx.events.push({ type: "journal.upserted", entry: toJournal(row) });
        await audit(
          c.tx,
          {
            actor: { kind: "system" },
            action: "write.dispatching",
            tool: e.tool,
            taskId: e.taskId,
            detail: { key: e.key, approvalId: e.approvalId, revision: e.revision },
          },
          this.clock.now(),
        );
        return { row, fresh: true };
      }
      const [existing] = await c.tx
        .select()
        .from(toolExecutions)
        .where(eq(toolExecutions.idempotencyKey, e.key));
      return { row: existing!, fresh: false };
    }, outer);
  }

  settle(
    id: number,
    to: JournalStatus,
    s: { output?: unknown; settledBy?: SettledBy; note?: string },
    outer?: TxCtx,
  ) {
    return this.txr.run(async (c) => {
      const [cur] = await c.tx.select().from(toolExecutions).where(eq(toolExecutions.id, id)).for("update");
      journalMachine.assert(cur!.status as JournalStatus, to);
      const [row] = await c.tx
        .update(toolExecutions)
        .set({
          status: to,
          output: s.output ?? cur!.output,
          settledBy: s.settledBy ?? null,
          settledNote: s.note ?? null,
          updatedAt: iso(this.clock.now()),
        })
        .where(eq(toolExecutions.id, id))
        .returning();
      c.fx.events.push({ type: "journal.upserted", entry: toJournal(row!) });
      await audit(
        c.tx,
        {
          actor: { kind: "system" },
          action: `write.${to}`,
          tool: row!.tool,
          taskId: row!.taskId,
          detail: { key: row!.idempotencyKey, settledBy: s.settledBy ?? null, note: s.note ?? null },
        },
        this.clock.now(),
      );
      return row!;
    }, outer);
  }

  async forCall(taskId: string, toolCallId: string) {
    const [row] = await this.db
      .select()
      .from(toolExecutions)
      .where(and(eq(toolExecutions.taskId, taskId), eq(toolExecutions.toolCallId, toolCallId)))
      .orderBy(desc(toolExecutions.id))
      .limit(1);
    return row ?? null;
  }

  async forTask(taskId: string) {
    return this.db.select().from(toolExecutions).where(eq(toolExecutions.taskId, taskId));
  }

  /** A person answers "did this go through?" for a manual write with an unknown outcome. */
  answerManual(needsYouId: string, userId: string, wentThrough: boolean) {
    return this.txr.run(async (c) => {
      const item = await this.needsYou.get(needsYouId, c);
      if (!item || item.resolved || item.kind !== "did_it_go_through") return false;
      const p = item.payload as { journalId: number; taskId: string };
      await this.settle(
        p.journalId,
        wentThrough ? "succeeded" : "failed",
        {
          settledBy: "person",
          note: `${userId} said it ${wentThrough ? "went through" : "did not go through"}`,
        },
        c,
      );
      await this.needsYou.resolve(needsYouId, { by: userId, wentThrough }, c);
      await this.scheduler.wake(p.taskId, c);
      return true;
    });
  }
}
