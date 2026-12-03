import {
  canCancel,
  HEARTBEAT_EVERY_MS,
  isActive,
  LEASE_TTL_MS,
  type Task,
  type TaskState,
  taskMachine,
  type WaitReason,
} from "@opsdeck/shared";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { agents, leases, tasks } from "../db/schema";
import { nextId } from "../db/seed";
import { type Clock, iso } from "../lib/clock";
import { toTask } from "../lib/mappers";
import type { TxCtx, TxRunner } from "../lib/tx";

export { HEARTBEAT_EVERY_MS, LEASE_TTL_MS };

export interface NewTask {
  agentId: string;
  chatId: string;
  title: string;
  brief: string;
  requestedBy: Task["requestedBy"];
  caseId?: string | null;
  parentId?: string | null;
  dependsOn?: string[];
  priority?: number;
}

class Rollback extends Error {}

/** Hooks other modules register so the scheduler stays free of their details. */
export interface SchedulerHooks {
  /** A task left the active states: invalidate its pending approvals, etc. */
  onCancelled?: (c: TxCtx, taskId: string) => Promise<void>;
}

/**
 * Tasks, agent slots and chat turns (PLAN section 3). A task runs only while it holds both a
 * slot on its agent and its chat's turn, claimed together in one transaction or not at all.
 * Every wait, finish, failure and cancellation releases both.
 */
export class Scheduler {
  hooks: SchedulerHooks = {};

  constructor(
    private db: Db,
    private txr: TxRunner,
    private clock: Clock,
  ) {}

  async get(id: string, c?: TxCtx): Promise<Task | null> {
    const q = (c?.tx ?? this.db).select().from(tasks).where(eq(tasks.id, id));
    const [row] = await q;
    return row ? toTask(row) : null;
  }

  async row(id: string, c?: TxCtx) {
    const [row] = await (c?.tx ?? this.db).select().from(tasks).where(eq(tasks.id, id));
    return row ?? null;
  }

  createTask(t: NewTask, outer?: TxCtx): Promise<Task> {
    return this.txr.run(async (c) => {
      const { id, num } = await nextId(c.tx, "T");
      const deps = t.dependsOn ?? [];
      let state: TaskState = "queued";
      let waitReason: WaitReason | null = null;
      let waitingOn: string | null = null;
      if (deps.length) {
        const depRows = await c.tx.select().from(tasks).where(inArray(tasks.id, deps));
        const unmet = depRows.filter((d) => d.state !== "done");
        if (unmet.length) {
          state = "waiting";
          waitReason = "dependency";
          waitingOn = unmet.map((d) => d.id).join(",");
        }
      }
      const now = iso(this.clock.now());
      const [row] = await c.tx
        .insert(tasks)
        .values({
          id,
          num,
          title: t.title,
          agentId: t.agentId,
          chatId: t.chatId,
          caseId: t.caseId ?? null,
          requestedBy: t.requestedBy,
          parentId: t.parentId ?? null,
          dependsOn: deps,
          state,
          waitReason,
          waitingOn,
          priority: t.priority ?? 0,
          brief: t.brief,
          saved: { step: 0 },
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const task = toTask(row!);
      c.fx.events.push({ type: "task.upserted", task });
      if (state === "queued") c.fx.wake = true;
      return task;
    }, outer);
  }

  /**
   * Claim the next runnable task with both its leases, or nothing. Order: resuming tasks first,
   * then priority, then arrival.
   */
  async claimNext(worker: string): Promise<Task | null> {
    const candidates = await this.db
      .select()
      .from(tasks)
      .where(eq(tasks.state, "queued"))
      .orderBy(desc(tasks.resuming), desc(tasks.priority), asc(tasks.num))
      .limit(50);
    const busyChats = new Set<string>();
    for (const cand of candidates) {
      if (busyChats.has(cand.chatId)) continue;
      try {
        return await this.txr.run(async (c) => {
          const [agent] = await c.tx
            .select({ capacity: agents.capacity })
            .from(agents)
            .where(eq(agents.id, cand.agentId));
          const capacity = agent?.capacity ?? 1;
          const now = this.clock.now();
          const lease = {
            taskId: cand.id,
            worker,
            heartbeatAt: iso(now),
            expiresAt: iso(now + LEASE_TTL_MS),
          };

          const turn = await c.tx
            .insert(leases)
            .values({ kind: "chat_turn", resource: cand.chatId, slot: 0, ...lease })
            .onConflictDoNothing()
            .returning();
          if (!turn.length) {
            busyChats.add(cand.chatId);
            throw new Rollback();
          }
          const used = await c.tx
            .select({ slot: leases.slot })
            .from(leases)
            .where(and(eq(leases.kind, "agent_slot"), eq(leases.resource, cand.agentId)));
          const taken = new Set(used.map((u) => u.slot));
          const free = Array.from({ length: capacity }, (_, i) => i).find((i) => !taken.has(i));
          if (free === undefined) throw new Rollback();
          const slot = await c.tx
            .insert(leases)
            .values({ kind: "agent_slot", resource: cand.agentId, slot: free, ...lease })
            .onConflictDoNothing()
            .returning();
          if (!slot.length) throw new Rollback();

          const [row] = await c.tx
            .update(tasks)
            .set({
              state: "running",
              resuming: false,
              waitReason: null,
              waitingOn: null,
              updatedAt: iso(now),
            })
            .where(and(eq(tasks.id, cand.id), eq(tasks.state, "queued")))
            .returning();
          if (!row) throw new Rollback(); // someone else claimed it
          const task = toTask(row);
          c.fx.events.push({ type: "task.upserted", task });
          return task;
        });
      } catch (e) {
        if (e instanceof Rollback) continue;
        throw e;
      }
    }
    return null;
  }

  heartbeat(taskId: string, worker: string) {
    const now = this.clock.now();
    return this.db
      .update(leases)
      .set({ heartbeatAt: iso(now), expiresAt: iso(now + LEASE_TTL_MS) })
      .where(and(eq(leases.taskId, taskId), eq(leases.worker, worker)));
  }

  /** Does this worker still hold the task's leases? A worker that lost them must stop. */
  async holds(taskId: string, worker: string) {
    const rows = await this.db
      .select()
      .from(leases)
      .where(and(eq(leases.taskId, taskId), eq(leases.worker, worker)));
    return rows.length === 2;
  }

  /** Change state, enforcing the state machine. Leaving `running` releases both leases. */
  async transition(
    c: TxCtx,
    taskId: string,
    to: TaskState,
    patch: Partial<typeof tasks.$inferInsert> = {},
  ): Promise<Task> {
    const [cur] = await c.tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
    if (!cur) throw new Error(`No task ${taskId}`);
    taskMachine.assert(cur.state as TaskState, to);
    const [row] = await c.tx
      .update(tasks)
      .set({ ...patch, state: to, updatedAt: iso(this.clock.now()) })
      .where(eq(tasks.id, taskId))
      .returning();
    if (to !== "running") await c.tx.delete(leases).where(eq(leases.taskId, taskId));
    const task = toTask(row!);
    c.fx.events.push({ type: "task.upserted", task });
    if (to === "queued") c.fx.wake = true;
    if (taskMachine.isTerminal(to)) await this.settleDependents(c, task);
    return task;
  }

  wait(taskId: string, reason: WaitReason, on: string, outer?: TxCtx) {
    return this.txr.run(
      (c) => this.transition(c, taskId, "waiting", { waitReason: reason, waitingOn: on }),
      outer,
    );
  }

  /** What a waiting task waited for is settled: queue it to resume (it re-claims its leases). */
  wake(taskId: string, outer?: TxCtx) {
    return this.txr.run(async (c) => {
      const cur = await this.row(taskId, c);
      if (cur?.state !== "waiting") return cur ? toTask(cur) : null;
      return this.transition(c, taskId, "queued", { resuming: true, waitReason: null, waitingOn: null });
    }, outer);
  }

  finish(taskId: string, r: { outcome: string; result?: Record<string, unknown> }, outer?: TxCtx) {
    return this.txr.run(
      (c) => this.transition(c, taskId, "done", { outcome: r.outcome, result: r.result ?? null }),
      outer,
    );
  }

  fail(taskId: string, reason: string, outer?: TxCtx) {
    return this.txr.run((c) => this.transition(c, taskId, "failed", { outcome: reason }), outer);
  }

  /** Children waiting on this task, dependents waiting on it, and parents waiting on it. */
  private async settleDependents(c: TxCtx, done: Task) {
    const waiting = await c.tx.select().from(tasks).where(eq(tasks.state, "waiting"));
    for (const w of waiting) {
      // Settling one dependent can settle others (a failed dependency wakes its parent), so
      // re-check: this list was read before any of that happened.
      if ((await this.row(w.id, c))?.state !== "waiting") continue;
      const on = (w.waitingOn ?? "").split(",").filter(Boolean);
      if (w.waitReason === "dependency" && w.dependsOn.includes(done.id)) {
        if (done.state !== "done") {
          await this.transition(c, w.id, "failed", {
            outcome: `Dependency ${done.id} ${done.state}: ${done.outcome ?? ""}`.trim(),
          });
          continue;
        }
        const deps = await c.tx.select().from(tasks).where(inArray(tasks.id, w.dependsOn));
        if (deps.every((d) => d.state === "done"))
          await this.transition(c, w.id, "queued", { resuming: true, waitReason: null, waitingOn: null });
      } else if (w.waitReason === "child" && on.includes(done.id)) {
        const kids = await c.tx.select().from(tasks).where(inArray(tasks.id, on));
        if (kids.every((k) => taskMachine.isTerminal(k.state as TaskState)))
          await this.transition(c, w.id, "queued", { resuming: true, waitReason: null, waitingOn: null });
      }
    }
  }

  /**
   * Cancel a task by ID (never by guess). Queued and waiting tasks stop at once; a running task
   * stops at its next step boundary. Unfinished children are cancelled the same way.
   */
  requestCancel(taskId: string, user: { id: string; role: string }, outer?: TxCtx) {
    return this.txr.run(async (c) => {
      const t = await this.get(taskId, c);
      if (!t) return { ok: false as const, reason: "not_found" };
      if (!canCancel(t, user)) return { ok: false as const, reason: "forbidden" };
      if (!isActive(t.state)) return { ok: false as const, reason: `already ${t.state}` };
      await this.cancelTree(c, taskId);
      return { ok: true as const };
    }, outer);
  }

  private async cancelTree(c: TxCtx, taskId: string) {
    const cur = await this.row(taskId, c);
    if (!cur || !isActive(cur.state as TaskState)) return;
    if (cur.state === "running") {
      const [row] = await c.tx
        .update(tasks)
        .set({ cancelRequested: true })
        .where(eq(tasks.id, taskId))
        .returning();
      c.fx.events.push({ type: "task.upserted", task: toTask(row!) });
    } else {
      await this.transition(c, taskId, "cancelled", { outcome: "Cancelled" });
    }
    await this.hooks.onCancelled?.(c, taskId);
    const kids = await c.tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.parentId, taskId));
    for (const k of kids) await this.cancelTree(c, k.id);
  }

  /** Expired leases: the worker died or stalled. Requeue the task to resume from saved state. */
  async reapExpired(): Promise<string[]> {
    const now = iso(this.clock.now());
    const expired = await this.db.select().from(leases).where(lt(leases.expiresAt, now));
    const ids = [...new Set(expired.map((l) => l.taskId))];
    for (const id of ids) {
      await this.txr.run(async (c) => {
        await c.tx.delete(leases).where(eq(leases.taskId, id));
        const cur = await this.row(id, c);
        if (cur?.state === "running") await this.transition(c, id, "queued", { resuming: true });
      });
    }
    return ids;
  }

  /** On boot in a single-process deployment, every lease belongs to a dead worker. */
  async releaseAllLeases() {
    await this.db
      .update(leases)
      .set({ expiresAt: iso(0) })
      .where(sql`true`);
    return this.reapExpired();
  }

  async saveState(taskId: string, patch: Partial<Task["saved"]>, outer?: TxCtx) {
    return this.txr.run(async (c) => {
      const cur = await this.row(taskId, c);
      const saved = { ...(cur!.saved as object), ...patch };
      await c.tx
        .update(tasks)
        .set({ saved, updatedAt: iso(this.clock.now()) })
        .where(eq(tasks.id, taskId));
    }, outer);
  }
}
