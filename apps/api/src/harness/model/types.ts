import type { ToolCall } from "@opsdeck/shared";

/** OpsDeck's provider-neutral message format. Stored history maps to this; adapters map it out. */
export type ChatMsg =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; toolCalls?: ToolCall[]; reasoning?: ReasoningData }
  | { role: "tool"; toolCallId: string; content: string; status?: string };

export interface ReasoningData {
  provider: string;
  data: Record<string, unknown>; // kept exactly as received, sent back where required
}

export interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type ModelPurpose = "task" | "routing" | "classify";

export interface ModelRequest {
  model: string;
  system: string;
  messages: ChatMsg[];
  tools: ToolSchema[];
  maxTokens?: number;
  meta: { purpose: ModelPurpose; agentId?: string; role?: string; taskId?: string; vertical?: string };
  onText?: (delta: string) => void;
}

export type FinishReason = "stop" | "tool_calls" | "length" | "content_filter" | "error";

export interface Usage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ModelResponse {
  text: string;
  toolCalls: ToolCall[];
  reasoning?: ReasoningData;
  finish: FinishReason;
  usage: Usage;
  model: string;
  retries: number;
  error?: string;
}

export interface ModelAdapter {
  readonly name: string;
  readonly mock: boolean;
  complete(req: ModelRequest): Promise<ModelResponse>;
}
