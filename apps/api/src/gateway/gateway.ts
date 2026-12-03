import {
  type Agent,
  type Approval,
  type InvalidationReason,
  idempotencyKey,
  isWriteRisk,
  outsideChatOnly,
  payloadHash,
  ReconcileOutcome,
  type Role,
  replyAddress,
  roleAtLeast,
  type Task,
  type ToolCall,
  type ToolPolicy,
  type ToolResult,
  unknownWritePlan,
} from "@opsdeck/shared";
import { eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { agents, tasks, users } from "../db/schema";
import { audit } from "../harness/audit";
import type { NeedsYou } from "../harness/needs-you";
import type { Scheduler } from "../harness/scheduler";
import type { Clock } from "../lib/clock";
import type { TxRunner } from "../lib/tx";
import type { ToolImpl, ToolOutcome, ToolRegistry } from "../tools/registry";
import type { Approvals } from "./approvals";
import type { Journal, JournalRow } from "./journal";
import { evaluatePolicy, loadPolicy, type PolicyLookups } from "./policy";

/** Thrown by the crash-injection hook: the worker "dies" right after a dispatch. */
export class SimulatedCrash extends Error {
  constructor(tool: string) {
    super(`Simulated crash after dispatching ${tool}`);
    this.name = "SimulatedCrash";
  }
}

export interface CallCtx {
  task: Task;
  worker: string;
}

export interface GatewayDeps {
  db: Db;
  txr: TxRunner;
  clock: Clock;
  tools: ToolRegistry;
  approvals: Approvals;
  journal: Journal;
  scheduler: Scheduler;
  needsYou: NeedsYou;
  lookups: PolicyLookups;
  replyDomain: string;
}

const result = (
  call: ToolCall,
  status: ToolResult["status"],
  content: string,
  extra: Partial<ToolResult> = {},
): ToolResult => ({
  toolCallId: call.id,
  tool: call.name,
  status,
  content,
  ...extra,
});

/**
 * The one rule: every action goes through here (PLAN section 2). The model proposes; the
 * gateway checks the allowlist, validates, applies policy, asks a person when it should,
 * re-checks after any wait, journals writes, and audits every step.
 */
export class Gateway {
  faults: { crashAfterDispatch?: (tool: string) => boolean } = {};

  constructor(private d: GatewayDeps) {}

  private async agent(id: string) {
    const [a] = await this.d.db.select().from(agents).where(eq(agents.id, id));
    if (!a) throw new Error(`No agent ${id}`);
    return a;
  }

  private audit(ctx: CallCtx, action: string, tool: string, detail: Record<string, unknown>) {
    return this.d.txr.run((c) =>
      audit(
        c.tx,
        { actor: { kind: "agent", id: ctx.task.agentId }, action, tool, taskId: ctx.task.id, detail },
        this.d.clock.now(),
      ),
    );
  }

  async propose(ctx: CallCtx, call: ToolCall): Promise<ToolResult> {
    const agent = await this.agent(ctx.task.agentId);
    let args: Record<string, unknown>;
    try {
      const parsed = JSON.parse(call.arguments || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("arguments must be a JSON object");
      args = parsed;
    } catch (e) {
      await this.audit(ctx, "tool.invalid", call.name, {
        reason: "bad JSON",
        raw: call.arguments.slice(0, 500),
      });
      return result(
        call,
        "error",
        `Your arguments for ${call.name} aren't valid JSON (${(e as Error).message}). Send a JSON object.`,
      );
    }

    // Allowlist, including a handoff's target (rule 10).
    // An outside agent that hasn't passed the AG-UI check gets chat only, whatever its allowlist says.
    const chatOnly = outsideChatOnly(agent as unknown as Pick<Agent, "role" | "agui">);
    const allowed = chatOnly
      ? false
      : call.name === "handoff"
        ? agent.handoffTargets.includes(String(args.to))
        : agent.tools.includes(call.name);
    if (!allowed) {
      await this.audit(ctx, "tool.denied", call.name, { args });
      const why =
        call.name === "handoff"
          ? `You can't hand work to "${String(args.to)}". You can hand off to: ${agent.handoffTargets.join(", ") || "nobody"}.`
          : chatOnly
            ? "You haven't passed OpsDeck's AG-UI check, so you can chat but not use tools."
            : `${call.name} isn't one of your tools.`;
      return result(call, "denied", why);
    }

    const tool = this.d.tools.get(call.name);
    if (!tool) return result(call, "error", `Unknown tool ${call.name}.`);
    const parsed = tool.schema.safeParse(args);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`)
        .join("; ");
      await this.audit(ctx, "tool.invalid", call.name, { args, issues });
      return result(call, "error", `Invalid input for ${call.name}: ${issues}. Fix it and try again.`);
    }
    const input = parsed.data as Record<string, unknown>;

    const policy = await loadPolicy(this.d.db, call.name);
    const verdict = await evaluatePolicy(policy, input, this.d.lookups);
    await this.audit(ctx, "tool.proposed", call.name, {
      input,
      mode: verdict.mode,
      minApproverRole: verdict.minApproverRole,
      reasons: verdict.reasons,
    });

    if (verdict.mode === "block")
      return result(
        call,
        "blocked",
        `Blocked by policy: ${verdict.reasons.join("; ")}. Don't retry this; tell your teammates or the staff why.`,
      );
    if (verdict.mode === "auto") return this.execute(ctx, call, tool, input, policy, null);

    const approval = await this.d.txr.run(async (c) => {
      const a = await this.d.approvals.create(c, {
        task: ctx.task,
        toolCallId: call.id,
        tool: call.name,
        payload: input,
        minApproverRole: verdict.minApproverRole,
      });
      await this.d.scheduler.wait(ctx.task.id, "approval", a.id, c);
      return a;
    });
    return result(call, "pending_approval", `Waiting for approval ${approval.id}: ${approval.summary}`);
  }

  /** Settle a tool call that has no result yet: after an approval decision, a person's answer, or a crash. */
  async resolve(ctx: CallCtx, call: ToolCall): Promise<ToolResult> {
    const row = await this.d.journal.forCall(ctx.task.id, call.id);
    if (row) {
      const approval = row.approvalId ? await this.d.approvals.get(row.approvalId) : null;
      if (row.status === "succeeded") {
        if (approval) await this.d.txr.run((c) => this.d.approvals.markExecuted(c, approval.id));
        return this.fromOutput(call, row, approval);
      }
      if (row.status === "failed") return this.fromOutput(call, row, approval);
      const tool = this.d.tools.get(row.tool)!;
      return this.settleUnknown(ctx, call, tool, row, approval);
    }
    const approval = await this.d.approvals.forCall(ctx.task.id, call.id);
    if (!approval) return this.propose(ctx, call); // crashed before the proposal was recorded
    switch (approval.status) {
      case "approved":
        return this.executeApproved(ctx, call, approval);
      case "rejected":
        return result(
          call,
          "rejected",
          `A person rejected this: ${approval.decision?.reason ?? "no reason given"}. Don't retry it as is.`,
        );
      case "invalidated":
        return result(
          call,
          "error",
          `Not sent: ${approval.invalidation?.detail ?? "the approval was invalidated"}.`,
        );
      case "pending":
        await this.d.scheduler.wait(ctx.task.id, "approval", approval.id);
        return result(call, "pending_approval", `Still waiting for approval ${approval.id}.`);
      default:
        return result(call, "error", `Approval ${approval.id} is ${approval.status}.`);
    }
  }

  /** Checks at execution time (rule 6), then dispatch exactly the approved revision. */
  private async executeApproved(ctx: CallCtx, call: ToolCall, a: Approval): Promise<ToolResult> {
    const fail = async (reason: InvalidationReason, detail: string) => {
      await this.d.txr.run((c) => this.d.approvals.invalidate(c, a.id, reason, detail));
      return result(
        call,
        "error",
        `Not sent: ${detail}. The approval was invalidated; propose again if it still makes sense.`,
      );
    };
    const revs = await this.d.approvals.revisions(a.id);
    const rev = revs.find((r) => r.revision === a.decision?.revision);
    if (!rev || a.decision?.revision !== a.latestRevision)
      return fail("superseded", "a newer revision exists than the one approved");
    if (rev.hash !== a.decision.hash || (await payloadHash(rev.payload)) !== rev.hash)
      return fail("hash_mismatch", "the approved payload doesn't match its hash");
    if (Date.parse(a.expiresAt) <= this.d.clock.now())
      return fail("expired", "the approval expired before it could run");

    const [t] = await this.d.db.select().from(tasks).where(eq(tasks.id, ctx.task.id));
    if (t?.cancelRequested || t?.state === "cancelled")
      return fail("task_cancelled", "the task was cancelled");
    if (t?.dependsOn.length) {
      const deps = await this.d.db.select().from(tasks).where(inArray(tasks.id, t.dependsOn));
      if (deps.some((x) => x.state !== "done"))
        return fail("dependency_failed", "a task this depends on hasn't finished");
    }

    const policy = await loadPolicy(this.d.db, a.tool);
    const verdict = await evaluatePolicy(policy, rev.payload, this.d.lookups);
    if (verdict.mode === "block")
      return fail("policy_changed", `policy now blocks it: ${verdict.reasons.join("; ")}`);
    const [approver] = await this.d.db.select().from(users).where(eq(users.id, a.decision.by));
    if (!approver || !roleAtLeast(approver.role as Role, verdict.minApproverRole))
      return fail(
        "role_insufficient",
        `the approver's role (${approver?.role ?? "unknown"}) is no longer enough; it needs ${verdict.minApproverRole}`,
      );

    const tool = this.d.tools.get(a.tool);
    if (!tool) return fail("policy_changed", `the tool ${a.tool} is no longer connected`);
    return this.execute(ctx, call, tool, rev.payload, policy, {
      approval: a,
      revision: rev.revision,
      hash: rev.hash,
      edited: rev.revision > 1,
    });
  }

  private async execute(
    ctx: CallCtx,
    call: ToolCall,
    tool: ToolImpl,
    input: Record<string, unknown>,
    policy: ToolPolicy,
    approved: { approval: Approval; revision: number; hash: string; edited: boolean } | null,
  ): Promise<ToolResult> {
    // Reads and internal tools run directly; there is nothing outside to reconcile.
    if (!isWriteRisk(policy.risk) || !policy.protection) {
      const out = await tool.call(input, { taskId: ctx.task.id }, ctx);
      await this.audit(ctx, out.ok ? "tool.succeeded" : "tool.failed", call.name, {
        input,
        output: out.text.slice(0, 2000),
      });
      return this.fromOutcome(call, out, approved ? input : undefined);
    }
    const key = await idempotencyKey(ctx.task.id, call.id, approved?.hash ?? null);
    const { row, fresh } = await this.d.journal.begin({
      taskId: ctx.task.id,
      toolCallId: call.id,
      tool: call.name,
      key,
      input,
      protection: policy.protection,
      approvalId: approved?.approval.id ?? null,
      revision: approved?.revision ?? null,
    });
    if (!fresh) return this.resolve(ctx, call);
    return this.dispatch(
      ctx,
      call,
      tool,
      row,
      approved?.approval ?? null,
      "response",
      approved?.edited ?? false,
    );
  }

  private meta(ctx: CallCtx, key: string) {
    return {
      idempotencyKey: key,
      taskId: ctx.task.id,
      replyTo: ctx.task.caseId ? replyAddress(ctx.task.caseId, this.d.replyDomain) : undefined,
    };
  }

  private async dispatch(
    ctx: CallCtx,
    call: ToolCall,
    tool: ToolImpl,
    row: JournalRow,
    approval: Approval | null,
    settledBy: "response" | "resend" | "reconcile",
    edited: boolean,
  ): Promise<ToolResult> {
    const input = row.input as Record<string, unknown>;
    let out: ToolOutcome;
    try {
      out = await tool.call(input, this.meta(ctx, row.idempotencyKey), ctx);
    } catch (e) {
      if (e instanceof SimulatedCrash) throw e;
      // No clear answer: the write may or may not have happened.
      const unknown = await this.d.journal.settle(row.id, "unknown", { note: (e as Error).message });
      return this.settleUnknown(ctx, call, tool, unknown, approval);
    }
    if (this.faults.crashAfterDispatch?.(tool.def.name)) throw new SimulatedCrash(tool.def.name);

    const settled = await this.d.journal.settle(row.id, out.ok ? "succeeded" : "failed", {
      output: out.ok ? { text: out.text, data: out.data } : { text: out.text, code: out.code },
      settledBy,
    });
    await this.d.txr.run(async (c) => {
      if (approval && out.ok) await this.d.approvals.markExecuted(c, approval.id);
      if (approval && !out.ok && out.code === "verify_failed")
        await this.d.approvals.invalidate(c, approval.id, "verify_failed", out.text);
    });
    return this.fromOutput(call, settled, approval, edited);
  }

  /** Settle a write whose outcome is unknown, using only its declared protection. Never retry blindly. */
  private async settleUnknown(
    ctx: CallCtx,
    call: ToolCall,
    tool: ToolImpl,
    row: JournalRow,
    approval: Approval | null,
  ): Promise<ToolResult> {
    if (row.status === "dispatching")
      row = await this.d.journal.settle(row.id, "unknown", {
        note: "the worker stopped before recording an answer",
      });
    let plan = unknownWritePlan(row.protection as ToolPolicy["protection"] & string);
    if (plan === "resend") {
      row = await this.d.journal.settle(row.id, "dispatching", {
        note: "resending with the same idempotency key",
      });
      return this.dispatch(ctx, call, tool, row, approval, "resend", false);
    }
    if (plan === "reconcile") {
      const check = this.d.tools.get(`reconcile_${row.tool}`);
      const out = check
        ? await check.call({ idempotency_key: row.idempotencyKey }, {}).catch(() => null)
        : null;
      const data = out?.ok ? out.data : null;
      const parsed = data ? ReconcileOutcome.safeParse(data) : null;
      if (parsed?.success && parsed.data.found) {
        const settled = await this.d.journal.settle(row.id, "succeeded", {
          output: { text: `${out!.text} (verified after an interruption: ${parsed.data.evidence})`, data },
          settledBy: "reconcile",
          note: parsed.data.evidence,
        });
        if (approval) await this.d.txr.run((c) => this.d.approvals.markExecuted(c, approval.id));
        return this.fromOutput(call, settled, approval);
      }
      if (parsed?.success && !parsed.data.found && parsed.data.authoritative) {
        row = await this.d.journal.settle(row.id, "dispatching", {
          note: `not found (${parsed.data.detail}); sending again`,
        });
        return this.dispatch(ctx, call, tool, row, approval, "reconcile", false);
      }
      plan = "ask_person";
    }
    await this.d.txr.run(async (c) => {
      await this.d.needsYou.add(
        "did_it_go_through",
        `ny-j-${row.id}`,
        {
          journalId: row.id,
          taskId: ctx.task.id,
          tool: row.tool,
          summary: approval?.summary ?? `${row.tool} for ${ctx.task.id}`,
        },
        c,
      );
      await this.d.scheduler.wait(ctx.task.id, "reconcile", String(row.id), c);
    });
    return result(
      call,
      "pending_approval",
      `Couldn't confirm whether ${row.tool} went through. A person has been asked.`,
    );
  }

  private fromOutcome(call: ToolCall, out: ToolOutcome, executedInput?: unknown): ToolResult {
    if (!out.ok) return result(call, "error", out.text, { data: { code: out.code } });
    const shot = typeof out.data.screenshot === "string" ? out.data.screenshot : undefined;
    return result(call, "success", out.text, { data: out.data, executedInput, screenshot: shot });
  }

  private fromOutput(call: ToolCall, row: JournalRow, approval: Approval | null, edited = false): ToolResult {
    const o = (row.output ?? {}) as { text?: string; data?: Record<string, unknown>; code?: string };
    if (row.status !== "succeeded")
      return result(call, "error", o.text ?? "The tool failed.", { data: { code: o.code ?? "tool_error" } });
    const note =
      edited && approval
        ? ` A person edited your draft before approving revision ${row.revision}; this is exactly what was sent.`
        : "";
    const data = o.data ?? {};
    return result(call, "success", `${o.text ?? "Done."}${note}`, {
      data,
      executedInput: approval ? row.input : undefined,
      screenshot: typeof data.screenshot === "string" ? data.screenshot : undefined,
    });
  }
}
