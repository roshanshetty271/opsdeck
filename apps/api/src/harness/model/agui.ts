import type {
  Event as AguiEvent,
  Message as AguiMessage,
  Tool as AguiTool,
  RunAgentInput,
} from "@ag-ui/core";
import { EventSchema } from "@ag-ui/core/schemas";
import type { ToolCall } from "@opsdeck/shared";
import type { ChatMsg, ModelAdapter, ModelRequest, ModelResponse, ToolSchema } from "./types";

/**
 * Outside agents over AG-UI (decision 21). To the loop, a conforming agent is one more model
 * adapter: OpsDeck sends the task's history and the tools the agent may use, the agent streams
 * text and tool calls back, and OpsDeck runs those calls through its gateway. Every OpsDeck task
 * is its own remote thread, and each step is a new run carrying the full history, so the agent
 * continues from whatever results the gateway produced: success, edited, rejected or blocked.
 */

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export const threadFor = (taskId: string) => `opsdeck-${taskId}`;

/** What one AG-UI run produced, kept whole so the conformance check can grade it. */
export interface AguiRun {
  status: number;
  contentType: string;
  events: AguiEvent[];
  invalid: { raw: string; problem: string }[];
  /** Assistant text, in order. */
  text: string;
  /** Tool calls the agent wants OpsDeck to run (no result streamed by the agent itself). */
  toolCalls: ToolCall[];
  /** Tool calls the agent ran on its own backend: outside OpsDeck's gateway. */
  ownToolCalls: { id: string; name: string }[];
  finished: Extract<AguiEvent, { type: "RUN_FINISHED" }> | null;
  error: string | null;
}

/** Server-sent events: `data:` lines joined per event, blank line ends an event. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let data: string[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    buf += done ? "\n\n" : dec.decode(value, { stream: true });
    let nl = buf.indexOf("\n");
    while (nl >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line === "") {
        if (data.length) yield data.join("\n");
        data = [];
      } else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      nl = buf.indexOf("\n");
    }
    if (done) return;
  }
}

/** Post one run and read its event stream to the end. Network failures throw. */
export async function runAgui(
  endpoint: string,
  input: RunAgentInput,
  opts: { fetch?: Fetch; timeoutMs?: number; onText?: (delta: string) => void } = {},
): Promise<AguiRun> {
  const res = await (opts.fetch ?? fetch)(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
  });
  const run: AguiRun = {
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    events: [],
    invalid: [],
    text: "",
    toolCalls: [],
    ownToolCalls: [],
    finished: null,
    error: null,
  };
  if (!res.ok || !res.body) {
    run.error = `HTTP ${res.status}`;
    await res.body?.cancel();
    return run;
  }
  if (!run.contentType.includes("text/event-stream")) {
    run.error = `expected text/event-stream, got ${run.contentType || "no content type"}`;
    await res.body.cancel();
    return run;
  }

  const calls = new Map<string, { id: string; name: string; args: string; resulted: boolean }>();
  let lastCall: string | null = null;
  const texts = new Map<string, string>();
  for await (const raw of sseData(res.body)) {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      run.invalid.push({ raw: raw.slice(0, 200), problem: "not JSON" });
      continue;
    }
    const parsed = EventSchema.safeParse(json);
    if (!parsed.success) {
      run.invalid.push({ raw: raw.slice(0, 200), problem: parsed.error.issues[0]?.message ?? "invalid" });
      continue;
    }
    const e = parsed.data as AguiEvent;
    run.events.push(e);
    switch (e.type) {
      case "TEXT_MESSAGE_CONTENT":
      case "TEXT_MESSAGE_CHUNK": {
        const delta = e.delta ?? "";
        const id = e.messageId ?? "_";
        if ("role" in e && e.role && e.role !== "assistant") break;
        texts.set(id, (texts.get(id) ?? "") + delta);
        if (delta) opts.onText?.(delta);
        break;
      }
      case "TOOL_CALL_START":
        calls.set(e.toolCallId, { id: e.toolCallId, name: e.toolCallName, args: "", resulted: false });
        lastCall = e.toolCallId;
        break;
      case "TOOL_CALL_ARGS": {
        const c = calls.get(e.toolCallId);
        if (c) c.args += e.delta;
        break;
      }
      case "TOOL_CALL_CHUNK": {
        const id: string | null = e.toolCallId ?? lastCall;
        if (!id) break;
        if (!calls.has(id)) calls.set(id, { id, name: e.toolCallName ?? "", args: "", resulted: false });
        const c = calls.get(id)!;
        if (e.toolCallName && !c.name) c.name = e.toolCallName;
        c.args += e.delta ?? "";
        lastCall = id;
        break;
      }
      case "TOOL_CALL_RESULT": {
        const c = calls.get(e.toolCallId);
        if (c) c.resulted = true;
        else run.ownToolCalls.push({ id: e.toolCallId, name: "?" });
        break;
      }
      case "RUN_FINISHED":
        run.finished = e;
        break;
      case "RUN_ERROR":
        run.error = e.message || "the agent reported an error";
        break;
    }
  }
  run.text = [...texts.values()].filter(Boolean).join("\n");
  for (const c of calls.values()) {
    if (c.resulted) run.ownToolCalls.push({ id: c.id, name: c.name });
    else run.toolCalls.push({ id: c.id, name: c.name, arguments: c.args || "{}" });
  }
  if (!run.finished && !run.error) run.error = "the stream ended without RUN_FINISHED";
  return run;
}

const ERROR_STATUS = /^(error|denied|blocked|rejected|timeout|cancelled): /;

/**
 * OpsDeck's history as AG-UI messages. IDs come from each message's position, and history is
 * append-only, so a message keeps its ID across every run on the thread.
 */
export function toAguiMessages(system: string, messages: ChatMsg[]): AguiMessage[] {
  const out: AguiMessage[] = system ? [{ id: "m0-system", role: "system", content: system }] : [];
  messages.forEach((m, i) => {
    const id = `m${i + 1}-${m.role}`;
    if (m.role === "user") out.push({ id, role: "user", content: m.content });
    else if (m.role === "assistant")
      out.push({
        id,
        role: "assistant",
        ...(m.content ? { content: m.content } : {}),
        ...(m.toolCalls?.length
          ? {
              toolCalls: m.toolCalls.map((c) => ({
                id: c.id,
                type: "function" as const,
                function: { name: c.name, arguments: c.arguments },
              })),
            }
          : {}),
      });
    else {
      // A result that isn't a success carries the reason in `error` too, so an agent can tell a
      // rejected or blocked call from a completed one without parsing the text.
      const failed = (m.status && m.status !== "success") || ERROR_STATUS.test(m.content);
      out.push({
        id,
        role: "tool",
        toolCallId: m.toolCallId,
        content: m.content,
        ...(failed ? { error: m.content } : {}),
      });
    }
  });
  return out;
}

export const toAguiTools = (tools: ToolSchema[]): AguiTool[] =>
  tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));

export class AguiAdapter implements ModelAdapter {
  readonly name = "agui";
  readonly mock = false;

  constructor(
    readonly endpoint: string,
    private opts: { fetch?: Fetch; timeoutMs?: number } = {},
  ) {}

  async complete(req: ModelRequest): Promise<ModelResponse> {
    const taskId = req.meta.taskId ?? `adhoc-${crypto.randomUUID()}`;
    const input: RunAgentInput = {
      threadId: threadFor(taskId),
      runId: crypto.randomUUID(),
      messages: toAguiMessages(req.system, req.messages),
      tools: toAguiTools(req.tools),
      context: [],
      state: {},
      forwardedProps: { opsdeck: { taskId: req.meta.taskId, agentId: req.meta.agentId } },
    };
    const usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: 0 };
    let run: AguiRun;
    try {
      run = await runAgui(this.endpoint, input, { ...this.opts, onText: req.onText });
    } catch (e) {
      return this.failed(`couldn't reach the outside agent: ${(e as Error).message}`);
    }
    for (const u of run.finished?.usage ?? []) {
      usage.inputTokens += u.inputTokens ?? 0;
      usage.outputTokens += u.outputTokens ?? 0;
      usage.cachedInputTokens += u.cachedInputTokens ?? 0;
    }
    if (run.error) return { ...this.failed(`the outside agent failed: ${run.error}`), usage };

    const notes: string[] = [];
    // Actions the agent took on its own backend are outside OpsDeck's approvals: say so.
    for (const c of run.ownToolCalls)
      notes.push(
        `(Ran ${c.name === "?" ? "a tool" : c.name} on its own system, outside OpsDeck's approvals.)`,
      );
    const outcome = run.finished?.outcome;
    if (outcome?.type === "interrupt")
      notes.push(
        `(Paused for its own approval: ${outcome.interrupts.map((i) => i.message ?? i.reason).join("; ")}. That approval is enforced by the agent, not OpsDeck.)`,
      );
    const text = [run.text, ...notes].filter(Boolean).join("\n");
    return {
      text,
      toolCalls: run.toolCalls,
      finish: run.toolCalls.length ? "tool_calls" : "stop",
      usage,
      model: `agui:${new URL(this.endpoint).host}`,
      retries: 0,
    };
  }

  private failed(error: string): ModelResponse {
    return {
      text: "",
      toolCalls: [],
      finish: "error",
      error,
      usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: 0 },
      model: "agui",
      retries: 0,
    };
  }
}
