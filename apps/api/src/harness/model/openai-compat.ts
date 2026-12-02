import type { ToolCall } from "@opsdeck/shared";
import OpenAI from "openai";
import { Pricing } from "./pricing";
import type {
  ChatMsg,
  FinishReason,
  ModelAdapter,
  ModelRequest,
  ModelResponse,
  ReasoningData,
} from "./types";

type Msg = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/** Map our history to Chat Completions, sending reasoning data back where the provider gave it. */
export function toOpenAI(system: string, messages: ChatMsg[]): Msg[] {
  const out: Msg[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.content });
    else if (m.role === "tool") out.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
    else {
      const msg: Record<string, unknown> = { role: "assistant", content: m.content ?? "" };
      if (m.toolCalls?.length)
        msg.tool_calls = m.toolCalls.map((t) => ({
          id: t.id,
          type: "function",
          function: { name: t.name, arguments: t.arguments },
        }));
      if (m.reasoning) Object.assign(msg, m.reasoning.data); // reasoning_content / reasoning_details, as received
      out.push(msg as unknown as Msg);
    }
  }
  return out;
}

const RETRYABLE = new Set([408, 409, 429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Any provider that speaks Chat Completions: OpenRouter by default, or DeepSeek, Groq, Gemini,
 * OpenAI and Ollama via the base URL. Streams text, joins tool-call fragments by index, keeps
 * reasoning data, and reads usage from the last chunk.
 */
export class OpenAICompatAdapter implements ModelAdapter {
  readonly name = "openai-compat";
  readonly mock = false;
  private client: OpenAI;

  constructor(
    private cfg: { apiKey: string; baseUrl: string; fallbackModel?: string },
    private pricing: Pricing,
  ) {
    this.client = new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseUrl, maxRetries: 0 });
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    let retries = 0;
    let model = req.model;
    for (;;) {
      try {
        const r = await this.once({ ...req, model });
        return { ...r, retries };
      } catch (e) {
        const status = (e as { status?: number }).status ?? 0;
        retries++;
        if ((RETRYABLE.has(status) || status === 0) && retries <= 3) {
          await sleep(400 * 2 ** (retries - 1));
          continue;
        }
        if (this.cfg.fallbackModel && model !== this.cfg.fallbackModel) {
          model = this.cfg.fallbackModel;
          continue;
        }
        return {
          text: "",
          toolCalls: [],
          finish: "error",
          usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: 0 },
          model,
          retries,
          error: (e as Error).message,
        };
      }
    }
  }

  private async once(req: ModelRequest): Promise<Omit<ModelResponse, "retries">> {
    const stream = await this.client.chat.completions.create({
      model: req.model,
      messages: toOpenAI(req.system, req.messages),
      tools: req.tools.length
        ? req.tools.map((t) => ({
            type: "function" as const,
            function: { name: t.name, description: t.description, parameters: t.parameters },
          }))
        : undefined,
      max_tokens: req.maxTokens ?? 2048,
      stream: true,
      stream_options: { include_usage: true },
    });

    let text = "";
    let finish: string | null = null;
    const calls = new Map<number, { id: string; name: string; args: string }>();
    const reasoning: Record<string, unknown> = {};
    let usage:
      | {
          prompt_tokens?: number;
          completion_tokens?: number;
          prompt_tokens_details?: { cached_tokens?: number };
          cost?: number;
        }
      | undefined;

    for await (const chunk of stream) {
      if (chunk.usage) usage = chunk.usage as typeof usage;
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta as Record<string, unknown> & typeof choice.delta;
      if (delta.content) {
        text += delta.content;
        req.onText?.(delta.content);
      }
      // Reasoning fields differ by provider; keep whatever arrives, exactly.
      if (typeof delta.reasoning_content === "string")
        reasoning.reasoning_content = `${reasoning.reasoning_content ?? ""}${delta.reasoning_content}`;
      if (typeof delta.reasoning === "string")
        reasoning.reasoning = `${reasoning.reasoning ?? ""}${delta.reasoning}`;
      if (Array.isArray(delta.reasoning_details))
        reasoning.reasoning_details = [
          ...((reasoning.reasoning_details as unknown[]) ?? []),
          ...delta.reasoning_details,
        ];
      for (const tc of delta.tool_calls ?? []) {
        const cur = calls.get(tc.index) ?? { id: "", name: "", args: "" };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        calls.set(tc.index, cur);
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    }

    const toolCalls: ToolCall[] = [...calls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([i, c]) => ({
        id: c.id || `call_${i}_${crypto.randomUUID().slice(0, 8)}`,
        name: c.name,
        arguments: c.args,
      }));
    // Some providers report "stop" while returning tool calls: tool calls win.
    const reason: FinishReason =
      toolCalls.length && finish !== "length"
        ? "tool_calls"
        : finish === "length"
          ? "length"
          : finish === "content_filter"
            ? "content_filter"
            : "stop";
    const u = {
      inputTokens: usage?.prompt_tokens ?? 0,
      cachedInputTokens: usage?.prompt_tokens_details?.cached_tokens ?? 0,
      outputTokens: usage?.completion_tokens ?? 0,
    };
    const costUsd =
      typeof usage?.cost === "number" ? usage.cost : Pricing.cost(u, await this.pricing.price(req.model));
    const r: ReasoningData | undefined = Object.keys(reasoning).length
      ? { provider: "openai-compat", data: reasoning }
      : undefined;
    return { text, toolCalls, reasoning: r, finish: reason, usage: { ...u, costUsd }, model: req.model };
  }
}
