import {
  type AgentCapabilities,
  type BaseEvent,
  EventType,
  type Message,
  type RunAgentInput,
  type Tool,
} from "@ag-ui/core";
import { RunAgentInputSchema } from "@ag-ui/core/schemas";
import { EventEncoder } from "@ag-ui/encoder";
import { Hono } from "hono";
import { stream } from "hono/streaming";

/**
 * A reference outside agent for OpsDeck, speaking AG-UI over HTTP and SSE. It needs no model key:
 * it follows a few plain-language patterns deterministically, which is enough to prove the
 * contract OpsDeck relies on (decision 21):
 *   - it uses the tools the host passes in each run, and never runs them itself;
 *   - it continues from tool results sent in a later run, including edited, rejected and
 *     blocked ones, and never retries a call a person turned down;
 *   - it keeps one thread per host task, so a pending call on one thread doesn't block another.
 *
 * Patterns it understands in the task text:
 *   - `call the tool NAME with {json}` (several, joined by "then"), and `include the word "W"`;
 *   - anything naming a person ("Look up Jordan Smith and send them a check-in"): it searches the
 *     CRM with `search_customers`, then emails them with `send_email` when the host offers it.
 */

const text = (m: Message | undefined): string => {
  if (!m || !("content" in m) || m.content == null) return "";
  if (typeof m.content === "string") return m.content;
  return (m.content as { type: string; text?: string }[]).map((p) => p.text ?? "").join("");
};

/** The JSON object that starts at `from` in `s`, by matching braces outside strings. */
function jsonAt(s: string, from: number): { json: string; end: number } | null {
  const start = s.indexOf("{", from);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return { json: s.slice(start, i + 1), end: i + 1 };
  }
  return null;
}

interface Step {
  tool: string;
  args: Record<string, unknown>;
}

/** Explicit instructions: "call the tool NAME with {...}", in order. */
export function explicitSteps(task: string): Step[] {
  const steps: Step[] = [];
  const re = /call the tool ([a-z][a-z0-9_]*) with /gi;
  for (let m = re.exec(task); m; m = re.exec(task)) {
    const found = jsonAt(task, m.index + m[0].length);
    if (!found) continue;
    try {
      steps.push({ tool: m[1]!, args: JSON.parse(found.json) });
    } catch {
      // not valid JSON: ignore this instruction
    }
    re.lastIndex = found.end;
  }
  return steps;
}

const STOP_WORDS = new Set(["Task", "Case", "Today", "Look", "Find", "Send", "Please", "Policyholder"]);

/** The first "First Last" in the task, skipping words that start sentences in OpsDeck briefs. */
export function personIn(task: string): string | null {
  for (const m of task.matchAll(/\b([A-Z][a-z]+) ([A-Z][a-z]+)\b/g))
    if (!STOP_WORDS.has(m[1]!) && !STOP_WORDS.has(m[2]!)) return `${m[1]} ${m[2]}`;
  return null;
}

type Decision =
  | { kind: "call"; say?: string; tool: string; args: Record<string, unknown> }
  | { kind: "reply"; say: string };

/**
 * What to do next on a thread, from its messages alone. The latest user message is the task;
 * everything after it is this agent's own work so far.
 */
export function decide(messages: Message[], tools: Tool[]): Decision {
  const lastUser = messages.findLastIndex((m) => m.role === "user");
  const task = text(messages[lastUser]);
  const after = messages.slice(lastUser + 1);
  const results = after.filter((m): m is Extract<Message, { role: "tool" }> => m.role === "tool");
  const offered = new Set(tools.map((t) => t.name));
  const last = results.at(-1);
  const word = task.match(/include the word "([^"]+)"/i)?.[1];
  const sign = (s: string) => (word ? `${s} ${word}` : s);

  // A call a person rejected, a policy blocked, or that failed: stop and say so. Never retry it.
  if (last?.error) {
    const name = after
      .flatMap((m) => (m.role === "assistant" ? (m.toolCalls ?? []) : []))
      .find((c) => c.id === last.toolCallId)?.function.name;
    return {
      kind: "reply",
      say: sign(`The ${name ?? "tool"} call didn't go through, so I stopped there: ${last.error}`),
    };
  }

  const steps = explicitSteps(task);
  if (steps.length) {
    const next = steps[results.length];
    if (!next) return { kind: "reply", say: sign(`Done. ${steps.at(-1)!.tool} returned: ${text(last)}`) };
    if (!offered.has(next.tool))
      return { kind: "reply", say: sign(`I wasn't given a tool called ${next.tool}, so I can't do that.`) };
    return { kind: "call", tool: next.tool, args: next.args };
  }

  const person = personIn(task);
  if (!person || !offered.has("search_customers"))
    return {
      kind: "reply",
      say: "I'm the reference outside agent. Ask me to look someone up, or to call a tool with some JSON.",
    };
  if (results.length === 0)
    return {
      kind: "call",
      say: `Looking up ${person}.`,
      tool: "search_customers",
      args: { query: person },
    };
  const found = text(results[0]);
  if (results.length === 1) {
    const email = found.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0];
    if (!email) return { kind: "reply", say: `I couldn't find ${person} in the CRM.` };
    if (!offered.has("send_email"))
      return {
        kind: "reply",
        say: `Found ${person}: ${found.split("\n")[0]}. I can't email them with my tools.`,
      };
    const first = person.split(" ")[0];
    return {
      kind: "call",
      say: `Found ${person}. Drafting a short check-in for approval.`,
      tool: "send_email",
      args: {
        to: email,
        subject: "Checking in",
        body: `Hi ${first},\n\nJust checking in to see if there's anything we can help with this month.\n\nBest,\nThe agency team`,
      },
    };
  }
  return { kind: "reply", say: `Sent the check-in to ${person}. ${text(last)}`.trim() };
}

/** Thread state: messages by ID, in arrival order. A host may send the full history or only new messages. */
class Threads {
  private threads = new Map<string, Map<string, Message>>();
  merge(threadId: string, incoming: Message[]): Message[] {
    const t = this.threads.get(threadId) ?? new Map<string, Message>();
    this.threads.set(threadId, t);
    for (const m of incoming) t.set(m.id, m);
    return [...t.values()];
  }
  remember(threadId: string, m: Message) {
    this.threads.get(threadId)?.set(m.id, m);
  }
}

export const capabilities: AgentCapabilities = {
  identity: {
    name: "OpsDeck reference agent",
    type: "deterministic",
    description: "Proves OpsDeck's AG-UI contract without a model key",
    version: "0.1.0",
  },
  transport: { streaming: true },
  tools: { supported: true, clientProvided: true, parallelCalls: false },
  humanInTheLoop: { supported: true, approvals: true, approveWithEdits: true },
};

export function createOutsideAgent() {
  const app = new Hono();
  const threads = new Threads();

  app.get("/agent/capabilities", (c) => c.json(capabilities));

  app.post("/agent", async (c) => {
    const parsed = RunAgentInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "invalid input" }, 422);
    const input = parsed.data as RunAgentInput;
    const encoder = new EventEncoder({ accept: c.req.header("accept") });
    const history = threads.merge(input.threadId, input.messages);
    const d = decide(history, input.tools);

    c.header("content-type", "text/event-stream");
    c.header("cache-control", "no-cache");
    return stream(c, async (s) => {
      const send = (e: BaseEvent) => s.write(encoder.encodeSSE(e));
      const ids = { msg: crypto.randomUUID(), call: `call_${crypto.randomUUID().slice(0, 8)}` };
      await send({ type: EventType.RUN_STARTED, threadId: input.threadId, runId: input.runId });
      const say = d.say;
      if (say) {
        await send({ type: EventType.TEXT_MESSAGE_START, messageId: ids.msg, role: "assistant" });
        for (const chunk of say.match(/\S+\s*/g) ?? [say])
          await send({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: ids.msg, delta: chunk });
        await send({ type: EventType.TEXT_MESSAGE_END, messageId: ids.msg });
      }
      if (d.kind === "call") {
        const args = JSON.stringify(d.args);
        await send({
          type: EventType.TOOL_CALL_START,
          toolCallId: ids.call,
          toolCallName: d.tool,
          parentMessageId: ids.msg,
        });
        await send({ type: EventType.TOOL_CALL_ARGS, toolCallId: ids.call, delta: args });
        await send({ type: EventType.TOOL_CALL_END, toolCallId: ids.call });
        threads.remember(input.threadId, {
          id: ids.msg,
          role: "assistant",
          ...(say ? { content: say } : {}),
          toolCalls: [{ id: ids.call, type: "function", function: { name: d.tool, arguments: args } }],
        });
      } else threads.remember(input.threadId, { id: ids.msg, role: "assistant", content: say });
      await send({
        type: EventType.RUN_FINISHED,
        threadId: input.threadId,
        runId: input.runId,
        outcome: { type: "success", ...(d.kind === "call" ? { pendingToolCallIds: [ids.call] } : {}) },
      });
    });
  });

  return app;
}
