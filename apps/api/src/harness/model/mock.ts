import type { ChatMsg, ModelAdapter, ModelRequest, ModelResponse } from "./types";

export interface MockTurn {
  text?: string;
  toolCalls?: { name: string; args: Record<string, unknown> }[];
}

/** A scripted model: given the request (agent, brief, history), return the next turn. */
export type MockScript = (req: ModelRequest) => MockTurn;

// Illustrative pricing for mock receipts: the provisional default's list price.
const MOCK_PRICE = { input: 0.02, output: 0.2 };
const approxTokens = (s: string) => Math.ceil(s.length / 4);

/**
 * Mock mode: no key, no cost. Each vertical's script plays its scenario through the same
 * interface as a real model, so the harness, gateway and UI are exercised for real.
 */
export class MockAdapter implements ModelAdapter {
  readonly name = "mock";
  readonly mock = true;
  private n = 0;

  constructor(
    private scripts: Record<string, MockScript>,
    private fallback: MockScript = () => ({ text: "Done." }),
  ) {}

  async complete(req: ModelRequest): Promise<ModelResponse> {
    const key =
      req.meta.purpose === "task"
        ? `${req.meta.vertical}:${req.meta.role}`
        : `${req.meta.vertical}:${req.meta.purpose}`;
    const script = this.scripts[key] ?? this.scripts[`*:${req.meta.role}`] ?? this.fallback;
    const turn = script(req);
    const toolCalls = (turn.toolCalls ?? []).map((t) => ({
      id: `call_${++this.n}_${t.name}`,
      name: t.name,
      arguments: JSON.stringify(t.args),
    }));
    const text = turn.text ?? "";
    if (text && req.onText) for (const w of text.match(/\S+\s*/g) ?? []) req.onText(w);
    const input =
      approxTokens(req.system) + req.messages.reduce((a, m) => a + approxTokens(JSON.stringify(m)), 0);
    const output = approxTokens(text) + toolCalls.reduce((a, t) => a + approxTokens(t.arguments), 0) + 10;
    const cached = Math.floor(approxTokens(req.system) * 0.9);
    const costUsd =
      ((input - cached) * MOCK_PRICE.input + cached * MOCK_PRICE.input * 0.05 + output * MOCK_PRICE.output) /
      1e6;
    return {
      text,
      toolCalls,
      finish: toolCalls.length ? "tool_calls" : "stop",
      usage: { inputTokens: input, cachedInputTokens: cached, outputTokens: output, costUsd },
      model: "mock",
      retries: 0,
    };
  }
}

/** Helpers for writing scripts against the conversation so far. */
export const toolResults = (messages: ChatMsg[]) => {
  const calls = new Map<string, string>();
  for (const m of messages)
    if (m.role === "assistant") for (const c of m.toolCalls ?? []) calls.set(c.id, c.name);
  return messages
    .filter((m): m is Extract<ChatMsg, { role: "tool" }> => m.role === "tool")
    .map((m) => ({ name: calls.get(m.toolCallId) ?? "?", content: m.content }));
};
export const lastResult = (messages: ChatMsg[], name: string) =>
  toolResults(messages)
    .filter((r) => r.name === name)
    .at(-1)?.content;
export const called = (messages: ChatMsg[], name: string) =>
  toolResults(messages).some((r) => r.name === name);
export const userText = (messages: ChatMsg[]) =>
  messages
    .filter((m): m is Extract<ChatMsg, { role: "user" }> => m.role === "user")
    .map((m) => m.content)
    .join("\n");
