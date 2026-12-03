import type { MessagePart, Task, ToolCall, ToolResult } from "@opsdeck/shared";
import { isWriteRisk, type RiskClass } from "@opsdeck/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { Core } from "../core";
import { agents, approvals, runs, tasks, toolExecutions, toolPolicies } from "../db/schema";
import type { CallCtx } from "../gateway/gateway";
import { iso } from "../lib/clock";
import { type AgentRow, systemPrompt, taskMessages, toolSchemas } from "./context";
import { AguiAdapter } from "./model/agui";
import type { ModelAdapter } from "./model/types";

export const STEP_BUDGET = 25;
/** A phone call is a conversation: every exchange is a step. */
export const CALL_STEP_BUDGET = 80;
const MAX_BAD_STEPS = 2;

export type StepOutcome = "continue" | "stop";

const DELIVERY_TOOLS: Record<string, "email" | "text"> = { send_email: "email", send_sms: "text" };

/**
 * One step of a task: settle any tool calls still waiting for a result, or make one model call
 * and run its tool calls through the gateway. Rebuilt from stored state every time, so a step
 * can run on any worker after any wait or restart.
 */
export class AgentLoop {
  private outside = new Map<string, AguiAdapter>();

  constructor(
    private core: Core,
    private model: ModelAdapter,
    private modelName: string,
  ) {}

  /** An outside agent is reached over AG-UI; every other agent uses the configured model. */
  private adapterFor(agent: AgentRow): ModelAdapter {
    const agui = agent.agui as { endpoint?: string } | null;
    if (agent.role !== "outside" || !agui?.endpoint) return this.model;
    const known = this.outside.get(agui.endpoint);
    if (known) return known;
    const a = new AguiAdapter(agui.endpoint);
    this.outside.set(agui.endpoint, a);
    return a;
  }

  private async agent(id: string): Promise<AgentRow> {
    const [a] = await this.core.db.select().from(agents).where(eq(agents.id, id));
    return a!;
  }

  async step(ctx: CallCtx): Promise<StepOutcome> {
    const { core } = this;
    const row = await core.scheduler.row(ctx.task.id);
    if (row?.state !== "running") return "stop";
    const task = (await core.scheduler.get(ctx.task.id))!;
    ctx.task = task;

    if (row.cancelRequested) {
      await this.finishCancelled(task);
      return "stop";
    }

    // 1. Tool calls from an earlier turn that still have no result (approval, person, crash).
    // They come first: providers require each tool call to be followed directly by its result.
    const unresolved = await this.unresolvedCalls(task);
    if (unresolved.length) return this.runCalls(ctx, unresolved);

    // 2. A change from staff, then children that finished since the last step.
    if (row.pendingChange) {
      await core.txr.run(async (c) => {
        await core.chats.post(
          {
            chatId: task.chatId,
            author: { kind: "system" },
            origin: "system",
            taskId: task.id,
            modelRole: "user",
            folded: true,
            parts: [{ type: "text", text: `Change from staff: ${row.pendingChange}` }],
          },
          c,
        );
        await c.tx.update(tasks).set({ pendingChange: null }).where(eq(tasks.id, task.id));
      });
    }
    await this.reportChildren(task);

    // 3. One model call.
    const budget = (task.saved.notes ?? "").includes("call:") ? CALL_STEP_BUDGET : STEP_BUDGET;
    if (task.saved.step >= budget) {
      await this.failTask(task, `Stopped after ${budget} steps without finishing.`);
      return "stop";
    }
    const agent = await this.agent(task.agentId);
    const team = await core.db.select().from(agents);
    const draftId = crypto.randomUUID();
    const res = await this.adapterFor(agent).complete({
      model: agent.model ?? this.modelName,
      system: systemPrompt(core, agent, team),
      messages: await taskMessages(core, task),
      tools: toolSchemas(core, agent),
      meta: {
        purpose: "task",
        agentId: agent.id,
        role: agent.role,
        taskId: task.id,
        vertical: core.vertical.id,
      },
      onText: (delta) =>
        void core.bus.publish([
          { type: "message.delta", chatId: task.chatId, draftId, agentId: agent.id, text: delta },
        ]),
    });
    await this.recordRun(task, res);

    if (res.finish === "error" || res.finish === "content_filter") {
      await this.failTask(
        task,
        res.finish === "error"
          ? `The model provider failed: ${res.error}`
          : "The provider's content filter stopped this run.",
      );
      return "stop";
    }
    if (res.finish === "length" && !res.toolCalls.length) {
      await this.failTask(task, "The model ran out of output tokens.");
      return "stop";
    }

    const parts: MessagePart[] = [];
    if (res.text) parts.push({ type: "text", text: res.text });
    if (res.toolCalls.length) parts.push({ type: "tool_calls", calls: res.toolCalls });
    if (res.reasoning)
      parts.push({ type: "reasoning", provider: res.reasoning.provider, data: res.reasoning.data });
    if (!parts.length) parts.push({ type: "text", text: "(no reply)" });
    // On a live call the reply is spoken to the caller; the chat shows it once, as the call line.
    const call = core.callHooks?.live(task.id) ?? null;
    await core.chats.post({
      chatId: task.chatId,
      author: { kind: "agent", id: agent.id },
      origin: "agent",
      taskId: task.id,
      modelRole: "assistant",
      folded: !res.text || !!call,
      parts,
    });
    await core.scheduler.saveState(task.id, { step: task.saved.step + 1 });
    if (call && res.text) await core.callHooks!.spoken(task.id, res.text);

    if (!res.toolCalls.length) {
      if (call) return core.callHooks!.afterTurn(task.id);
      await this.finishTask(task, res.text);
      return "stop";
    }
    return this.runCalls(ctx, res.toolCalls);
  }

  /** Every tool call gets a result before the next model call (harness rule 2). */
  private async runCalls(ctx: CallCtx, calls: ToolCall[]): Promise<StepOutcome> {
    const handoffs: string[] = [];
    let bad = 0;
    for (const call of calls) {
      const r = await this.core.gateway.resolve(ctx, call);
      if (r.status === "pending_approval") return "stop"; // the task now waits; the rest resolve on resume
      await this.appendResult(ctx.task, r);
      if (r.status === "error" || r.status === "denied") bad++;
      if (call.name === "handoff" && r.status === "success")
        handoffs.push(String((r.data as { taskId: string }).taskId));
    }
    if (bad === calls.length) {
      const strikes = (ctx.task.saved.notes?.match(/bad-step/g)?.length ?? 0) + 1;
      await this.core.scheduler.saveState(ctx.task.id, {
        notes: `${ctx.task.saved.notes ?? ""} bad-step`.trim(),
      });
      if (strikes > MAX_BAD_STEPS) {
        await this.failTask(
          ctx.task,
          "Stopped after repeated invalid tool calls. A person should take a look.",
        );
        return "stop";
      }
    }
    // A caller is never put on hold for teammates: a call's handoffs run while the call goes on.
    if (handoffs.length && !this.core.callHooks?.live(ctx.task.id)) {
      const live = await this.core.db
        .select()
        .from(tasks)
        .where(and(inArray(tasks.id, handoffs), inArray(tasks.state, ["queued", "running", "waiting"])));
      if (live.length) {
        await this.core.scheduler.wait(ctx.task.id, "child", live.map((t) => t.id).join(","));
        await this.core.scheduler.saveState(ctx.task.id, { notes: `${ctx.task.saved.notes ?? ""}`.trim() });
        return "stop";
      }
    }
    return "continue";
  }

  private async unresolvedCalls(task: Task): Promise<ToolCall[]> {
    const hist = await this.core.chats.taskHistory(task.id);
    const lastAssistant = [...hist].reverse().find((h) => h.role === "assistant");
    if (!lastAssistant) return [];
    const calls = lastAssistant.message.parts.find((p) => p.type === "tool_calls");
    if (calls?.type !== "tool_calls") return [];
    const answered = new Set(
      hist
        .flatMap((h) => h.message.parts)
        .filter((p) => p.type === "tool_result")
        .map((p) => (p as { result: ToolResult }).result.toolCallId),
    );
    return calls.calls.filter((c) => !answered.has(c.id));
  }

  private async appendResult(task: Task, r: ToolResult) {
    const { core } = this;
    await core.txr.run(async (c) => {
      await core.chats.post(
        {
          chatId: task.chatId,
          author: { kind: "agent", id: task.agentId },
          origin: "agent",
          taskId: task.id,
          modelRole: "tool",
          folded: true,
          parts: [{ type: "tool_result", result: r }],
        },
        c,
      );
      if (r.screenshot) {
        await core.chats.post(
          {
            chatId: task.chatId,
            author: { kind: "agent", id: task.agentId },
            origin: "agent",
            taskId: task.id,
            channel: "portal",
            parts: [
              {
                type: "screenshot",
                url: r.screenshot,
                caption: String((r.data as { caption?: string })?.caption ?? r.tool),
              },
            ],
          },
          c,
        );
        c.fx.events.push({
          type: "screen.updated",
          agentId: task.agentId,
          taskId: task.id,
          screen: {
            kind: "browser",
            url: String((r.data as { url?: string })?.url ?? ""),
            screenshot: r.screenshot,
            caption: String((r.data as { caption?: string })?.caption ?? ""),
          },
        });
      }
      // Only a send that the channel accepted reaches the customer (harness rule 11).
      const channel = DELIVERY_TOOLS[r.tool];
      if (channel && r.status === "success") {
        const sent = (r.executedInput ?? {}) as { to?: string; subject?: string; body?: string };
        await core.chats.post(
          {
            chatId: task.chatId,
            author: { kind: "agent", id: task.agentId },
            origin: "send_tool",
            channel,
            taskId: task.id,
            parts: [
              {
                type: "delivery",
                channel,
                to: String(sent.to ?? ""),
                subject: sent.subject,
                body: String(sent.body ?? ""),
                externalId: String(
                  (r.data as { messageId?: string; id?: string })?.messageId ??
                    (r.data as { id?: string })?.id ??
                    "",
                ),
              },
            ],
          },
          c,
        );
      }
    });
  }

  private async reportChildren(task: Task) {
    const kids = await this.core.db.select().from(tasks).where(eq(tasks.parentId, task.id));
    const reported = new Set(
      (task.saved.notes ?? "")
        .split(" ")
        .filter((w) => w.startsWith("reported:"))
        .map((w) => w.slice(9)),
    );
    const fresh = kids.filter(
      (k) => ["done", "failed", "cancelled"].includes(k.state) && !reported.has(k.id),
    );
    if (!fresh.length) return;
    const lines = fresh.map(
      (k) =>
        `${k.id} (${k.agentId}) ${k.state}: ${k.outcome ?? ""}${k.result ? ` ${JSON.stringify(k.result)}` : ""}`,
    );
    await this.core.chats.post({
      chatId: task.chatId,
      author: { kind: "system" },
      origin: "system",
      taskId: task.id,
      modelRole: "user",
      folded: true,
      parts: [{ type: "text", text: `Updates from your teammates:\n${lines.join("\n")}` }],
    });
    await this.core.scheduler.saveState(task.id, {
      notes: `${task.saved.notes ?? ""} ${fresh.map((k) => `reported:${k.id}`).join(" ")}`.trim(),
    });
    task.saved.notes = `${task.saved.notes ?? ""} ${fresh.map((k) => `reported:${k.id}`).join(" ")}`.trim();
  }

  private async recordRun(
    task: Task,
    r: {
      model: string;
      usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number; costUsd: number };
      retries: number;
      finish: string;
    },
  ) {
    const { core } = this;
    await core.db.insert(runs).values({
      taskId: task.id,
      purpose: "task",
      model: r.model,
      steps: 1,
      inputTokens: r.usage.inputTokens,
      cachedInputTokens: r.usage.cachedInputTokens,
      outputTokens: r.usage.outputTokens,
      costUsd: r.usage.costUsd,
      retries: r.retries,
      status: r.finish,
      createdAt: iso(core.clock.now()),
      finishedAt: iso(core.clock.now()),
    });
    await core.bus.publish([
      {
        type: "run.usage",
        taskId: task.id,
        model: r.model,
        inputTokens: r.usage.inputTokens,
        cachedInputTokens: r.usage.cachedInputTokens,
        outputTokens: r.usage.outputTokens,
        costUsd: r.usage.costUsd,
      },
    ]);
  }

  /** A task's verified result: its final words plus the data its successful writes returned. */
  private async verifiedResult(task: Task) {
    const writes = await this.core.db
      .select()
      .from(toolExecutions)
      .where(and(eq(toolExecutions.taskId, task.id), eq(toolExecutions.status, "succeeded")));
    const data: Record<string, unknown> = {};
    for (const w of writes) {
      const d = ((w.output as { data?: Record<string, unknown> })?.data ?? {}) as Record<string, unknown>;
      for (const [k, v] of Object.entries(d))
        if (!["screenshot", "url", "caption", "replayed", "found", "evidence"].includes(k)) data[k] = v;
    }
    return data;
  }

  private async finishTask(task: Task, text: string) {
    // Work it handed off is still going (a call's handoffs run while it talks): wait for it.
    const open = await this.core.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.parentId, task.id), inArray(tasks.state, ["queued", "running", "waiting"])));
    if (open.length) {
      await this.core.scheduler.wait(task.id, "child", open.map((t) => t.id).join(","));
      return;
    }
    // A person turned down this task's action (or the approval lapsed) and nothing later replaced
    // it: the job wasn't done. The task fails, so work that depends on it stops instead of, say,
    // emailing a customer a confirmation for a change that never happened.
    const asked = await this.core.db.select().from(approvals).where(eq(approvals.taskId, task.id));
    const last = asked.sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2))).at(-1);
    if (last?.status === "rejected" || last?.status === "invalidated") {
      await this.core.scheduler.fail(task.id, text.slice(0, 500) || `${last.summary}: ${last.status}`);
      return;
    }
    // It tried to change something outside (send, submit, write) and none of it went through:
    // say so, rather than letting its own words ("Not sent") read as done. A task that got one
    // write through (say, an email after a blocked text) did its job another way and finishes.
    const missed = await this.writesThatDidntHappen(task);
    if (missed) {
      await this.core.scheduler.fail(task.id, missed);
      return;
    }
    const result = await this.verifiedResult(task);
    await this.core.scheduler.finish(task.id, {
      outcome: text.slice(0, 500) || "Done",
      result: Object.keys(result).length ? result : undefined,
    });
  }

  /** Why the task's writes all failed, or null when one succeeded or it attempted none. */
  private async writesThatDidntHappen(task: Task): Promise<string | null> {
    const results = (await this.core.chats.taskHistory(task.id))
      .flatMap((h) => h.message.parts)
      .filter((p): p is Extract<MessagePart, { type: "tool_result" }> => p.type === "tool_result")
      .map((p) => p.result);
    if (!results.length) return null;
    const risks = new Map(
      (await this.core.db.select().from(toolPolicies)).map((p) => [p.tool, p.risk as RiskClass]),
    );
    const writes = results.filter((r) => isWriteRisk(risks.get(r.tool) ?? "read"));
    if (!writes.length || writes.some((r) => r.status === "success")) return null;
    const last = writes.at(-1)!;
    return `${last.tool} didn't go through (${last.status}): ${last.content}`.slice(0, 500);
  }

  async failTask(task: Task, reason: string) {
    const { core } = this;
    await core.txr.run(async (c) => {
      await core.chats.post(
        {
          chatId: task.chatId,
          author: { kind: "agent", id: task.agentId },
          origin: "agent",
          taskId: task.id,
          parts: [{ type: "text", text: `I couldn't finish ${task.id}: ${reason}` }],
        },
        c,
      );
      await core.scheduler.fail(task.id, reason, c);
    });
  }

  /** Cancelled at a step boundary. Writes already made are reported, never assumed undone. */
  private async finishCancelled(task: Task) {
    const { core } = this;
    const writes = await core.db
      .select()
      .from(toolExecutions)
      .where(and(eq(toolExecutions.taskId, task.id), eq(toolExecutions.status, "succeeded")));
    const done = writes.map((w) => {
      const d = ((w.output as { data?: Record<string, unknown> })?.data ?? {}) as Record<string, unknown>;
      const ref = d.confirmation ?? d.claim_number ?? d.messageId ?? d.id ?? d.noteId;
      return `${w.tool}${ref ? ` (${ref})` : ""}`;
    });
    const outcome = done.length ? `Cancelled after: ${done.join(", ")}` : "Cancelled";
    await core.txr.run(async (c) => {
      await core.approvals.invalidateForTask(c, task.id, "task_cancelled", "the task was cancelled");
      await core.scheduler.transition(c, task.id, "cancelled", { outcome, cancelRequested: false });
      await core.chats.post(
        {
          chatId: task.chatId,
          author: { kind: "agent", id: task.agentId },
          origin: "agent",
          taskId: task.id,
          parts: [{ type: "text", text: `Stopped ${task.id}. ${outcome}.` }],
        },
        c,
      );
    });
  }
}
