import {
  APPROVAL_TTL_MS,
  type Approval,
  type ApprovalDecision,
  type ApprovalRevision,
  type ApprovalStatus,
  approvalMachine,
  type InvalidationReason,
  payloadHash,
  type Role,
  roleAtLeast,
  type Task,
} from "@opsdeck/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { approvalRevisions, approvals, users } from "../db/schema";
import { nextId } from "../db/seed";
import { audit } from "../harness/audit";
import type { Chats } from "../harness/chats";
import type { NeedsYou } from "../harness/needs-you";
import type { Scheduler } from "../harness/scheduler";
import { type Clock, iso } from "../lib/clock";
import { toApproval, toRevision } from "../lib/mappers";
import type { TxCtx, TxRunner } from "../lib/tx";
import type { ToolRegistry } from "../tools/registry";
import { evaluatePolicy, loadPolicy, type PolicyLookups } from "./policy";
import { type FilingWords, summarize, verifyFacts } from "./summaries";

export type DecideResult =
  | { ok: true; approval: Approval }
  | {
      ok: false;
      code: "not_found" | "forbidden" | "stale_revision" | "not_pending" | "invalid" | "blocked" | "expired";
      message: string;
      latestRevision?: number;
    };

export interface ApprovalDeps {
  db: Db;
  txr: TxRunner;
  clock: Clock;
  chats: Chats;
  needsYou: NeedsYou;
  scheduler: Scheduler;
  tools: ToolRegistry;
  lookups: PolicyLookups;
  /** How the portal names a filing, for approval summaries. */
  filing?: FilingWords;
}

/**
 * Approvals bound to immutable revisions (harness rule 3). A decision only records itself and
 * queues the task; nothing executes inside the request (rule 5).
 */
export class Approvals {
  constructor(private d: ApprovalDeps) {}

  async revisions(approvalId: string, c?: TxCtx): Promise<ApprovalRevision[]> {
    const rows = await (c?.tx ?? this.d.db)
      .select()
      .from(approvalRevisions)
      .where(eq(approvalRevisions.approvalId, approvalId))
      .orderBy(asc(approvalRevisions.revision));
    return rows.map(toRevision);
  }

  async get(id: string, c?: TxCtx) {
    const [row] = await (c?.tx ?? this.d.db).select().from(approvals).where(eq(approvals.id, id));
    return row ? toApproval(row) : null;
  }

  async forCall(taskId: string, toolCallId: string, c?: TxCtx) {
    const rows = await (c?.tx ?? this.d.db)
      .select()
      .from(approvals)
      .where(and(eq(approvals.taskId, taskId), eq(approvals.toolCallId, toolCallId)))
      .orderBy(asc(approvals.createdAt));
    const row = rows.at(-1);
    return row ? toApproval(row) : null;
  }

  private async emit(c: TxCtx, approvalId: string) {
    const a = (await this.get(approvalId, c))!;
    c.fx.events.push({
      type: "approval.upserted",
      approval: a,
      revisions: await this.revisions(approvalId, c),
    });
    await this.d.needsYou.announce(c);
    return a;
  }

  async create(
    c: TxCtx,
    r: {
      task: Task;
      toolCallId: string;
      tool: string;
      payload: Record<string, unknown>;
      minApproverRole: Role;
    },
  ): Promise<Approval> {
    const { id } = await nextId(c.tx, "A");
    const now = this.d.clock.now();
    const hash = await payloadHash(r.payload);
    const summary = summarize(r.tool, r.payload, this.d.filing);
    await c.tx.insert(approvals).values({
      id,
      taskId: r.task.id,
      chatId: r.task.chatId,
      toolCallId: r.toolCallId,
      tool: r.tool,
      summary,
      status: "pending",
      latestRevision: 1,
      minApproverRole: r.minApproverRole,
      verify: verifyFacts(r.tool, r.payload),
      expiresAt: iso(now + APPROVAL_TTL_MS),
      createdAt: iso(now),
    });
    await c.tx.insert(approvalRevisions).values({
      approvalId: id,
      revision: 1,
      payload: r.payload,
      hash,
      editedBy: { kind: "agent", id: r.task.agentId },
      createdAt: iso(now),
    });
    const approvers = await c.tx.select({ id: users.id, role: users.role }).from(users);
    await this.d.chats.post(
      {
        chatId: r.task.chatId,
        author: { kind: "agent", id: r.task.agentId },
        origin: "agent",
        taskId: r.task.id,
        mentions: approvers.filter((u) => roleAtLeast(u.role as Role, r.minApproverRole)).map((u) => u.id),
        parts: [{ type: "approval_card", approvalId: id }],
      },
      c,
    );
    await audit(
      c.tx,
      {
        actor: { kind: "agent", id: r.task.agentId },
        action: "approval.requested",
        tool: r.tool,
        taskId: r.task.id,
        detail: { approvalId: id, revision: 1, hash, payload: r.payload },
      },
      now,
    );
    return this.emit(c, id);
  }

  private async setStatus(
    c: TxCtx,
    a: Approval,
    to: ApprovalStatus,
    patch: Partial<typeof approvals.$inferInsert> = {},
  ) {
    approvalMachine.assert(a.status, to);
    await c.tx
      .update(approvals)
      .set({ ...patch, status: to })
      .where(eq(approvals.id, a.id));
  }

  decide(approvalId: string, userId: string, d: ApprovalDecision): Promise<DecideResult> {
    return this.d.txr.run(async (c) => {
      const [row] = await c.tx.select().from(approvals).where(eq(approvals.id, approvalId)).for("update");
      if (!row) return { ok: false, code: "not_found", message: "No such approval" };
      const a = toApproval(row);
      const [user] = await c.tx.select().from(users).where(eq(users.id, userId));
      if (!user) return { ok: false, code: "forbidden", message: "Unknown user" };
      const role = user.role as Role;
      const now = this.d.clock.now();
      const actor = { kind: "user" as const, id: userId };

      if (d.action === "edit") {
        if (!roleAtLeast(role, "operator"))
          return { ok: false, code: "forbidden", message: "Viewers can't edit drafts" };
        if (a.status !== "pending" && a.status !== "approved")
          return { ok: false, code: "not_pending", message: `This approval is ${a.status}` };
        if (d.baseRevision !== a.latestRevision)
          return {
            ok: false,
            code: "stale_revision",
            message: `Revision ${a.latestRevision} is newer than the one you edited`,
            latestRevision: a.latestRevision,
          };
        const tool = this.d.tools.get(a.tool);
        const parsed = tool?.schema.safeParse(d.payload);
        if (!parsed?.success)
          return {
            ok: false,
            code: "invalid",
            message:
              parsed?.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") ??
              "unknown tool",
          };
        const payload = parsed.data as Record<string, unknown>;
        const verdict = await evaluatePolicy(await loadPolicy(c.tx, a.tool), payload, this.d.lookups);
        if (verdict.mode === "block")
          return { ok: false, code: "blocked", message: verdict.reasons.join("; ") };
        const revision = a.latestRevision + 1;
        const hash = await payloadHash(payload);
        await c.tx.insert(approvalRevisions).values({
          approvalId,
          revision,
          payload,
          hash,
          editedBy: actor,
          note: d.note ?? null,
          createdAt: iso(now),
        });
        if (a.status === "approved") await this.setStatus(c, a, "pending", { decision: null });
        await c.tx
          .update(approvals)
          .set({
            latestRevision: revision,
            minApproverRole: verdict.minApproverRole,
            summary: summarize(a.tool, payload, this.d.filing),
            verify: verifyFacts(a.tool, payload),
          })
          .where(eq(approvals.id, approvalId));
        await audit(
          c.tx,
          {
            actor,
            action: "approval.edited",
            tool: a.tool,
            taskId: a.taskId,
            detail: { approvalId, revision, hash, payload, note: d.note ?? null },
          },
          now,
        );
        return { ok: true, approval: await this.emit(c, approvalId) };
      }

      if (a.status !== "pending")
        return { ok: false, code: "not_pending", message: `This approval is ${a.status}` };
      if (!roleAtLeast(role, a.minApproverRole))
        return { ok: false, code: "forbidden", message: `Needs ${a.minApproverRole} or above` };

      if (d.action === "reject") {
        await this.setStatus(c, a, "rejected", {
          decision: {
            by: userId,
            at: iso(now),
            action: "reject",
            revision: a.latestRevision,
            hash: "",
            reason: d.reason,
          },
        });
        await audit(
          c.tx,
          {
            actor,
            action: "approval.rejected",
            tool: a.tool,
            taskId: a.taskId,
            detail: { approvalId, reason: d.reason },
          },
          now,
        );
        await this.d.scheduler.wake(a.taskId, c);
        return { ok: true, approval: await this.emit(c, approvalId) };
      }

      // approve: exactly the revision and hash the person saw
      const revs = await this.revisions(approvalId, c);
      const latest = revs.at(-1)!;
      if (d.revision !== latest.revision || d.hash !== latest.hash)
        return {
          ok: false,
          code: "stale_revision",
          message:
            d.revision !== latest.revision
              ? `You approved revision ${d.revision}, but revision ${latest.revision} is the latest`
              : `Revision ${latest.revision} doesn't match what you saw. Reload it and review again`,
          latestRevision: latest.revision,
        };
      if (Date.parse(a.expiresAt) <= now) {
        await this.invalidate(c, approvalId, "expired", "The approval expired before it was decided");
        return { ok: false, code: "expired", message: "This approval expired" };
      }
      await this.setStatus(c, a, "approved", {
        decision: {
          by: userId,
          at: iso(now),
          action: "approve",
          revision: latest.revision,
          hash: latest.hash,
          reason: null,
        },
      });
      await audit(
        c.tx,
        {
          actor,
          action: "approval.approved",
          tool: a.tool,
          taskId: a.taskId,
          detail: { approvalId, revision: latest.revision, hash: latest.hash },
        },
        now,
      );
      await this.d.scheduler.wake(a.taskId, c);
      return { ok: true, approval: await this.emit(c, approvalId) };
    });
  }

  async invalidate(c: TxCtx, approvalId: string, reason: InvalidationReason, detail: string) {
    const a = await this.get(approvalId, c);
    if (!a || (a.status !== "pending" && a.status !== "approved")) return;
    await this.setStatus(c, a, "invalidated", { invalidation: { reason, detail } });
    await audit(
      c.tx,
      {
        actor: { kind: "system" },
        action: "approval.invalidated",
        tool: a.tool,
        taskId: a.taskId,
        detail: { approvalId, reason, detail },
      },
      this.d.clock.now(),
    );
    await this.emit(c, approvalId);
  }

  async invalidateForTask(c: TxCtx, taskId: string, reason: InvalidationReason, detail: string) {
    const rows = await c.tx
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.taskId, taskId), inArray(approvals.status, ["pending", "approved"])));
    for (const r of rows) await this.invalidate(c, r.id, reason, detail);
  }

  markExecuted(c: TxCtx, approvalId: string) {
    return this.get(approvalId, c).then(async (a) => {
      if (a?.status === "approved") {
        await this.setStatus(c, a, "executed");
        await this.emit(c, approvalId);
      }
    });
  }
}
