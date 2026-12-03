import { InboundMessage } from "@opsdeck/shared";
import { and, eq, like } from "drizzle-orm";
import type { CallHooks, Core } from "../core";
import { agents, tasks } from "../db/schema";
import { iso } from "../lib/clock";
import type { Ingest } from "./ingest";

interface LiveCall {
  id: string;
  agentId: string;
  from: string;
  name: string;
  caseId: string;
  chatId: string;
  taskId: string;
  startedAt: number;
  transcript: { who: string; text: string }[];
  /** What the caller said while Phone was busy, handed over at its next turn. */
  heard: string[];
  /** The caller hung up; the line is free. */
  hungUp: boolean;
  /** Phone has been told the caller hung up: from here on it's ordinary work, not a call. */
  over: boolean;
}

export const BUSY_MESSAGE =
  "All our lines are busy right now. Please leave a short message after the tone and we'll get back to you.";

/**
 * Voice is a transport around the same loop (decision 25). The caller's speech arrives as text,
 * Phone works on text through the gateway like any agent, and its replies are spoken back. A call
 * opens or joins the caller's case: Lead owns the case and waits while Phone is on the line, then
 * wraps up. Phone has one line per unit of capacity; a caller who finds them all busy can leave a
 * voicemail, which is ingested like any other message.
 *
 * In v0.1 the speech runs in the browser (the customer's phone), so this class only sees text.
 */
export class Calls implements CallHooks {
  private calls = new Map<string, LiveCall>();
  private byTask = new Map<string, string>();

  constructor(
    private core: Core,
    private ingest: Ingest,
  ) {
    core.callHooks = this;
  }

  /** After a restart no call survives: tell any Phone task still waiting on one that it dropped. */
  async recover() {
    const { core } = this;
    const stuck = await core.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.state, "waiting"), like(tasks.waitingOn, "call:%")));
    for (const t of stuck) {
      await this.toModel(t.id, t.chatId, "The call dropped (the server restarted). The caller is gone.");
      await core.scheduler.wake(t.id);
    }
    return stuck.length;
  }

  private async lines() {
    const [phone] = await this.core.db.select().from(agents).where(eq(agents.role, "phone"));
    return { agentId: phone?.id ?? "phone", capacity: phone?.capacity ?? 1 };
  }

  private liveCount() {
    return [...this.calls.values()].filter((c) => !c.hungUp).length;
  }

  async start(from: string, callSid = `CA-${crypto.randomUUID().slice(0, 8)}`) {
    const { core } = this;
    const { agentId, capacity } = await this.lines();
    if (this.liveCount() >= capacity) return { busy: true as const, message: BUSY_MESSAGE };

    const linked = await this.ingest.callCase(
      InboundMessage.parse({
        channel: "call",
        sourceId: callSid,
        from,
        to: null,
        subject: null,
        body: "Incoming call",
        inReplyTo: null,
        references: [],
        receivedAt: iso(core.clock.now()),
      }),
    );
    if (!linked) return { busy: false as const, duplicate: true as const };
    const { kase, customer } = linked;
    const who = `${customer.name}${customer.id.startsWith("unknown:") ? "" : ` (${customer.id})`}`;

    // Lead owns the case and waits while Phone talks; Phone's task is its child.
    const phoneTask = await core.txr.run(async (c) => {
      const lead = await core.scheduler.createTask(
        {
          agentId: kase.ownerAgentId,
          chatId: kase.chatId,
          caseId: kase.id,
          title: `Call from ${customer.name}`,
          requestedBy: { kind: "customer", id: customer.id },
          brief: `Incoming call from ${who}, ${from}. Phone took the call; when it's done, wrap up the case.`,
          priority: kase.priority,
        },
        c,
      );
      await core.chats.ensureAgent(kase.chatId, agentId, c);
      const t = await core.scheduler.createTask(
        {
          agentId,
          chatId: kase.chatId,
          caseId: kase.id,
          parentId: lead.id,
          title: `Call with ${customer.name}`,
          requestedBy: { kind: "customer", id: customer.id },
          brief: `Live call from ${who}, ${from}. You're on the phone with them now: greet them, find out what they need, and keep your replies short enough to say out loud.`,
          priority: 10,
        },
        c,
      );
      await core.scheduler.saveState(t.id, { notes: `call:${callSid}` }, c);
      await core.scheduler.wait(lead.id, "child", t.id, c);
      return t;
    });

    const call: LiveCall = {
      id: callSid,
      agentId,
      from,
      name: customer.name,
      caseId: kase.id,
      chatId: kase.chatId,
      taskId: phoneTask.id,
      startedAt: core.clock.now(),
      transcript: [],
      heard: [],
      hungUp: false,
      over: false,
    };
    this.calls.set(callSid, call);
    this.byTask.set(phoneTask.id, callSid);
    await this.screen(call);
    return {
      busy: false as const,
      callId: callSid,
      caseId: kase.id,
      chatId: kase.chatId,
      taskId: phoneTask.id,
    };
  }

  get(callId: string) {
    const c = this.calls.get(callId);
    return c
      ? {
          id: c.id,
          caseId: c.caseId,
          chatId: c.chatId,
          taskId: c.taskId,
          hungUp: c.hungUp,
          transcript: c.transcript,
        }
      : null;
  }

  /** The caller said something. Phone hears it now if it's listening, else at its next turn. */
  async say(callId: string, text: string) {
    const call = this.calls.get(callId);
    if (!call || call.hungUp) return { ok: false as const, reason: "This call has ended." };
    const words = text.trim();
    if (!words) return { ok: true as const };
    call.transcript.push({ who: call.name, text: words });
    await this.core.chats.post({
      chatId: call.chatId,
      author: { kind: "customer", id: call.from, name: call.name },
      origin: "ingest",
      channel: "call",
      parts: [{ type: "text", text: words }],
    });
    call.heard.push(words);
    await this.screen(call);
    await this.deliverIfListening(call);
    return { ok: true as const };
  }

  async hangUp(callId: string) {
    const call = this.calls.get(callId);
    if (!call || call.hungUp) return { ok: false as const };
    call.hungUp = true;
    const secs = Math.round((this.core.clock.now() - call.startedAt) / 1000);
    await this.core.chats.post({
      chatId: call.chatId,
      author: { kind: "system" },
      origin: "system",
      channel: "call",
      parts: [{ type: "text", text: `Call ended after ${Math.floor(secs / 60)}m ${secs % 60}s.` }],
    });
    await this.deliverIfListening(call);
    // The line is free now; refresh Phone's status even if its task is still wrapping up.
    await this.core.bus.publish([
      { type: "screen.updated", agentId: call.agentId, taskId: call.taskId, screen: { kind: "idle" } },
    ]);
    return { ok: true as const };
  }

  /** Every line was busy: the caller's message goes in like any other inbound message. */
  async voicemail(from: string, body: string) {
    const { core } = this;
    return this.ingest.receive(
      InboundMessage.parse({
        channel: "call",
        sourceId: `VM-${crypto.randomUUID().slice(0, 8)}`,
        from,
        to: null,
        subject: null,
        body: `Voicemail (all lines were busy): ${body.trim()}`,
        inReplyTo: null,
        references: [],
        receivedAt: iso(core.clock.now()),
      }),
    );
  }

  // --- Hooks the agent loop uses -------------------------------------------------------------

  live(taskId: string) {
    const call = this.calls.get(this.byTask.get(taskId) ?? "");
    return call && !call.over ? { callId: call.id, to: call.from } : null;
  }

  onCall(agentId: string) {
    return [...this.calls.values()].some((c) => !c.hungUp && c.agentId === agentId);
  }

  async spoken(taskId: string, text: string) {
    const call = this.calls.get(this.byTask.get(taskId) ?? "");
    if (!call || call.hungUp) return;
    call.transcript.push({ who: "Phone", text });
    // Spoken to the caller, so it counts as reaching the customer (PLAN section 3).
    await this.core.chats.post({
      chatId: call.chatId,
      author: { kind: "agent", id: call.agentId },
      origin: "send_tool",
      channel: "call",
      taskId,
      parts: [{ type: "delivery", channel: "call", to: call.from, body: text, externalId: call.id }],
    });
    await this.screen(call);
  }

  async afterTurn(taskId: string): Promise<"continue" | "stop"> {
    const call = this.calls.get(this.byTask.get(taskId) ?? "");
    if (!call) return "stop";
    if (await this.handOver(call)) return "continue";
    await this.core.scheduler.wait(taskId, "person", `call:${call.id}`);
    // The caller may have spoken between the check and the wait.
    await this.deliverIfListening(call);
    return "stop";
  }

  // --- Internals ------------------------------------------------------------------------------

  /** Phone's task is waiting for the caller: hand over what they said and wake it. */
  private async deliverIfListening(call: LiveCall) {
    const row = await this.core.scheduler.row(call.taskId);
    if (row?.state !== "waiting" || row.waitingOn !== `call:${call.id}`) return;
    if (await this.handOver(call)) await this.core.scheduler.wake(call.taskId);
  }

  /** Move what the caller said (or their hanging up) into Phone's history. */
  private async handOver(call: LiveCall) {
    if (call.heard.length) {
      const said = call.heard.splice(0);
      await this.toModel(call.taskId, call.chatId, said.map((s) => `Caller: ${s}`).join("\n"));
      return true;
    }
    if (call.hungUp && !call.over) {
      call.over = true;
      await this.toModel(
        call.taskId,
        call.chatId,
        "The caller hung up. Sum up the call in a sentence or two for the team.",
      );
      return true;
    }
    return false;
  }

  private toModel(taskId: string, chatId: string, text: string) {
    return this.core.chats.post({
      chatId,
      author: { kind: "system" },
      origin: "system",
      taskId,
      modelRole: "user",
      folded: true,
      parts: [{ type: "text", text }],
    });
  }

  private async screen(call: LiveCall) {
    await this.core.bus.publish([
      {
        type: "screen.updated",
        agentId: call.agentId,
        taskId: call.taskId,
        screen: { kind: "call", callId: call.id, party: call.name, transcript: call.transcript.slice(-12) },
      },
    ]);
  }
}
