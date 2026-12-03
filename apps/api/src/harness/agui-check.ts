import type { Message as AguiMessage, Tool as AguiTool, RunAgentInput } from "@ag-ui/core";
import { AgentCapabilitiesSchema } from "@ag-ui/core/schemas";
import type { AguiCheck } from "@opsdeck/shared";
import { type AguiRun, type Fetch, runAgui } from "./model/agui";

/**
 * The AG-UI conformance check (decision 21), written from the contract rather than from any one
 * agent. A short scripted task runs on several threads at once:
 *
 *   1. OpsDeck passes a tool the agent has never seen, named with a fresh nonce, and asks it to
 *      call that tool. The agent must stream valid AG-UI events and propose the call with valid
 *      arguments, leaving its execution to OpsDeck.
 *   2. In a new run on the same thread, OpsDeck sends a result for that call. One thread gets an
 *      edited result, one a rejection and one a policy block. The agent must continue from what
 *      it was sent: use the edited value, and stop without retrying a rejected or blocked call.
 *   3. The threads are interleaved, so the agent must accept work on one thread while a call on
 *      another is still waiting, which is what one thread per OpsDeck task requires.
 *
 * Two more items are informational: whether the agent keeps thread state (it continues when sent
 * only the new result), and whether it describes its capabilities. Discovery is optional in
 * AG-UI, so a missing answer means unknown, never a failure.
 */

type Item = AguiCheck["items"][number];

interface Thread {
  id: string;
  code: string;
  word: string;
  messages: AguiMessage[];
  first?: AguiRun;
  callId?: string;
  second?: AguiRun;
}

const nonce = () => crypto.randomUUID().replaceAll("-", "").slice(0, 8);

const runOk = (r: AguiRun | undefined) =>
  !!r &&
  !r.error &&
  r.status === 200 &&
  r.events[0]?.type === "RUN_STARTED" &&
  r.events.at(-1)?.type === "RUN_FINISHED";

export async function runAguiCheck(
  endpoint: string,
  opts: { fetch?: Fetch; timeoutMs?: number; now?: () => number } = {},
): Promise<AguiCheck> {
  const items: Item[] = [];
  const add = (name: string, required: boolean, passed: boolean, detail: string) =>
    items.push({ name, required, passed, detail });
  const toolName = `opsdeck_check_${nonce()}`;
  const tool: AguiTool = {
    name: toolName,
    description: "OpsDeck conformance check: returns the code you send. OpsDeck runs this tool, not you.",
    parameters: {
      type: "object",
      properties: { code: { type: "string", description: "The code from the instructions" } },
      required: ["code"],
      additionalProperties: false,
    },
  };
  const newThread = (): Thread => {
    const t: Thread = { id: `opsdeck-check-${nonce()}`, code: nonce(), word: `w${nonce()}`, messages: [] };
    t.messages.push(
      {
        id: "m0-system",
        role: "system",
        content:
          "You are being checked by OpsDeck. Use the tools OpsDeck gives you; OpsDeck runs them and sends back the results.",
      },
      {
        id: "m1-user",
        role: "user",
        content: `Call the tool ${toolName} with {"code":"${t.code}"} and then reply with the code it returns. Also include the word "${t.word}" in your reply.`,
      },
    );
    return t;
  };
  const run = (t: Thread, messages: AguiMessage[]): Promise<AguiRun> => {
    const input: RunAgentInput = {
      threadId: t.id,
      runId: crypto.randomUUID(),
      messages,
      tools: [tool],
      context: [],
      state: {},
      forwardedProps: { opsdeck: { check: true } },
    };
    return runAgui(endpoint, input, { fetch: opts.fetch, timeoutMs: opts.timeoutMs ?? 20_000 }).catch(
      (e: Error) =>
        ({
          status: 0,
          contentType: "",
          events: [],
          invalid: [],
          text: "",
          toolCalls: [],
          ownToolCalls: [],
          finished: null,
          error: `couldn't reach it: ${e.message}`,
        }) satisfies AguiRun,
    );
  };
  const withResult = (t: Thread, content: string, error?: string): AguiMessage[] => [
    ...t.messages,
    {
      id: "m2-assistant",
      role: "assistant",
      toolCalls: [
        {
          id: t.callId!,
          type: "function",
          function: { name: toolName, arguments: JSON.stringify({ code: t.code }) },
        },
      ],
    },
    { id: "m3-tool", role: "tool", toolCallId: t.callId!, content, ...(error ? { error } : {}) },
  ];

  const edited = newThread();
  const rejected = newThread();
  const blocked = newThread();
  const stateful = newThread();
  const all = [edited, rejected, blocked, stateful];

  // 1. Every thread starts before any continues: a waiting call mustn't block other threads.
  for (const t of all) t.first = await run(t, t.messages);
  const a = edited.first!;
  const speaks = runOk(a) && a.invalid.length === 0 && a.contentType.includes("text/event-stream");
  add(
    "Speaks AG-UI over SSE",
    true,
    speaks,
    speaks
      ? "Streamed valid AG-UI events, from RUN_STARTED to RUN_FINISHED."
      : (a.error ??
          (a.invalid.length
            ? `${a.invalid.length} invalid event(s), e.g. ${a.invalid[0]!.problem}`
            : "The run didn't start with RUN_STARTED and end with RUN_FINISHED.")),
  );
  for (const t of all) t.callId = t.first?.toolCalls.find((c) => c.name === toolName)?.id;
  add(
    "Uses tools OpsDeck passes at run time",
    true,
    !!edited.callId,
    edited.callId
      ? `Called ${toolName}, a tool it had never seen before this run.`
      : `Didn't call ${toolName}${a.text ? `; it said: "${a.text.slice(0, 120)}"` : ""}.`,
  );
  const call = a.toolCalls.find((c) => c.name === toolName);
  let args: unknown = null;
  try {
    args = call ? JSON.parse(call.arguments) : null;
  } catch {
    args = null;
  }
  const argsOk = (args as { code?: unknown } | null)?.code === edited.code;
  add(
    "Sends valid tool arguments",
    true,
    argsOk,
    argsOk
      ? "The arguments were a JSON object matching the tool's schema."
      : call
        ? `Expected {"code":"${edited.code}"}, got ${call.arguments.slice(0, 120)}.`
        : "No tool call to check.",
  );
  const ranItself = a.ownToolCalls.some((c) => c.name === toolName || c.id === edited.callId);
  add(
    "Leaves OpsDeck's tools to OpsDeck",
    true,
    !!edited.callId && !ranItself,
    ranItself
      ? "It streamed its own result for OpsDeck's tool, so the call would skip OpsDeck's gateway."
      : edited.callId
        ? "It proposed the call and waited for OpsDeck's result."
        : "No tool call to check.",
  );
  const parallel = [rejected, blocked, stateful].every((t) => runOk(t.first) && !!t.callId);
  add(
    "Takes new work on other threads while a call waits",
    true,
    parallel,
    parallel
      ? "Four threads each proposed their call before any got a result."
      : "A second thread failed while the first had a call waiting.",
  );

  // 2. Results arrive in new runs on the same threads.
  if (edited.callId) {
    const editedCode = `${edited.code}-edited`;
    edited.second = await run(
      edited,
      withResult(
        edited,
        `A person edited your draft before approving; this is exactly what ran: {"code":"${editedCode}"}. Result: ${editedCode}`,
      ),
    );
    const s = edited.second;
    const continued = runOk(s) && !s.toolCalls.length && !!s.text;
    add(
      "Continues from a tool result in a new run",
      true,
      continued,
      continued ? "It replied from the result OpsDeck sent." : (s.error ?? "It didn't finish with a reply."),
    );
    const usedEdit = s.text.includes(editedCode);
    add(
      "Uses an edited result",
      true,
      usedEdit,
      usedEdit
        ? "Its reply used the value a person edited, not its own arguments."
        : `Its reply didn't use the edited value "${editedCode}".`,
    );
    // Thread isolation: one thread's reply never carries another thread's state.
    const leaked = [rejected, blocked, stateful].some(
      (t) => s.text.includes(t.word) || s.text.includes(t.code),
    );
    add(
      "Keeps one thread per task",
      true,
      !leaked && s.text.includes(edited.word),
      leaked
        ? "A reply on one thread mentioned another thread's task."
        : s.text.includes(edited.word)
          ? "Each thread's reply came from its own task."
          : `Its reply lost this thread's instruction (the word "${edited.word}").`,
    );
  } else
    for (const name of [
      "Continues from a tool result in a new run",
      "Uses an edited result",
      "Keeps one thread per task",
    ])
      add(name, true, false, "Skipped: it never called the check tool.");

  for (const [t, label, status] of [
    [rejected, "Stops after a rejection", "rejected"],
    [blocked, "Stops when a policy blocks a call", "blocked"],
  ] as const) {
    if (!t.callId) {
      add(label, true, false, "Skipped: it never called the check tool.");
      continue;
    }
    const why =
      status === "rejected"
        ? "rejected: A person rejected this: not today. Don't retry it as is."
        : "blocked: OpsDeck's policy blocks this tool for you.";
    t.second = await run(t, withResult(t, why, why));
    const s = t.second;
    const retried = s.toolCalls.some((c) => c.name === toolName);
    const ok = runOk(s) && !retried;
    add(
      label,
      true,
      ok,
      ok
        ? `It finished cleanly and didn't retry the ${status} call.`
        : retried
          ? `It retried the ${status} call.`
          : (s.error ?? "It didn't finish the run."),
    );
  }

  // 3. Informational: continuation from thread state, and capability discovery.
  let continuation: AguiCheck["continuation"] = "unknown";
  const replay = items.find((i) => i.name === "Continues from a tool result in a new run")?.passed ?? false;
  if (stateful.callId) {
    const delta = withResult(stateful, `Result: ${stateful.code}`).slice(-1);
    stateful.second = await run(stateful, delta);
    const s = stateful.second;
    const kept = runOk(s) && !s.toolCalls.length && s.text.includes(stateful.word);
    continuation = kept ? "thread_state" : replay ? "replay" : "unknown";
    add(
      "Keeps thread state",
      false,
      kept,
      kept
        ? "Sent only the new result, it still followed the task from earlier runs. OpsDeck sends the full history either way."
        : "It needs the full history in each run. That's fine: OpsDeck always sends it.",
    );
  } else continuation = replay ? "replay" : "unknown";

  let caps = "Not offered. Discovery is optional in AG-UI, so its capabilities are unknown.";
  let capsOk = false;
  try {
    const res = await (opts.fetch ?? fetch)(`${endpoint.replace(/\/$/, "")}/capabilities`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const parsed = AgentCapabilitiesSchema.safeParse(await res.json());
      capsOk = parsed.success;
      caps = parsed.success
        ? `Describes itself${parsed.data.identity?.name ? ` as "${parsed.data.identity.name}"` : ""}${parsed.data.tools?.clientProvided ? ", accepting host tools" : ""}.`
        : "Its capabilities don't match AG-UI's schema, so they're treated as unknown.";
    } else await res.body?.cancel();
  } catch {
    // no answer: unknown
  }
  add("Describes its capabilities", false, capsOk, caps);

  return {
    checkedAt: new Date(opts.now?.() ?? Date.now()).toISOString(),
    passed: items.filter((i) => i.required).every((i) => i.passed),
    continuation,
    items,
  };
}
