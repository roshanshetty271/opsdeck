import { type OwnChatCommand, OwnChatCommand as OwnChatCommandSchema, resolveStop } from "@opsdeck/shared";
import { z } from "zod";
import type { ModelAdapter } from "./model/types";

const NO_ACTION =
  /^\s*(thanks|thank you|thx|ty|ok|okay|great|perfect|got it|sounds good|cool|👍|🙏|❤️|😊)[\s!.,]*(you)?[\s!.]*$/i;
const ROLE_WORDS: [string, RegExp][] = [
  ["portal", /\b(portal|submit|endorse|endorsement|file (a|the) claim|carrier)\b/i],
  ["intake", /\b(find|look ?up|search|what's on|who is|renew|renewing)\b/i], // gathering comes before writing
  ["comms", /\b(email|e-mail|text|sms|write|draft|send|remind|reminder|message)\b/i],
  ["phone", /\b(call|phone|ring|voicemail)\b/i],
];

/**
 * Cheap routing decisions. In mock mode, or when a routing call fails, rules decide. With a real
 * model, one short call decides and the result is validated; a bad answer falls back to rules.
 */
export class Router {
  constructor(
    private model: ModelAdapter,
    private modelName: string,
    private record: (
      purpose: "routing" | "classify",
      usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number; costUsd: number },
      model: string,
    ) => Promise<void>,
  ) {}

  private async ask<T>(
    purpose: "routing" | "classify",
    system: string,
    user: string,
    schema: z.ZodType<T>,
  ): Promise<T | null> {
    if (this.model.mock) return null;
    const res = await this.model.complete({
      model: this.modelName,
      system,
      messages: [{ role: "user", content: user }],
      tools: [],
      maxTokens: 120,
      meta: { purpose },
    });
    await this.record(purpose, res.usage, res.model);
    const json = res.text.match(/\{[\s\S]*\}/)?.[0];
    if (!json) return null;
    try {
      const parsed = schema.safeParse(JSON.parse(json));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  /** "Thanks", "ok", an emoji: attach without starting work. */
  async needsAction(text: string): Promise<boolean> {
    if (NO_ACTION.test(text)) return false;
    if (text.trim().length > 40) return true;
    const r = await this.ask(
      "classify",
      'Does this customer message need any action from staff? Reply {"action": true|false}.',
      text,
      z.object({ action: z.boolean() }),
    );
    return r?.action ?? true;
  }

  /** A message in an agent's own chat: status, new work, a change, or cancel. Never guesses a cancel. */
  async ownChat(
    text: string,
    active: { id: string; title: string }[],
    replyToTaskId: string | null,
  ): Promise<OwnChatCommand> {
    const named = text.match(/\bT-\d+\b/)?.[0] ?? replyToTaskId ?? undefined;
    if (/\b(stop|cancel|abort|never ?mind)\b/i.test(text))
      return resolveStop(
        active.map((t) => t.id),
        named,
      );
    if (
      /^\s*(status|what('| a)?re you (working on|doing)|what are you up to|how('s| is) it going|where are we|any update)/i.test(
        text,
      ) ||
      /\bstatus\b\??\s*$/i.test(text)
    )
      return { kind: "status" };
    if (
      named &&
      active.some((t) => t.id === named) &&
      /\b(change|instead|actually|make it|use|update|switch)\b/i.test(text)
    )
      return { kind: "change", taskId: named, change: text };
    const r = await this.ask(
      "routing",
      `Classify a staff message to an AI agent. Active tasks: ${active.map((t) => `${t.id} "${t.title}"`).join(", ") || "none"}. Reply with JSON: {"kind":"status"} | {"kind":"new_work","brief":"..."} | {"kind":"change","taskId":"T-n","change":"..."} | {"kind":"cancel","taskId":"T-n"} | {"kind":"ask","question":"...","taskIds":[]}. Only use cancel or change when the task is clear.`,
      text,
      OwnChatCommandSchema,
    );
    if (r && (r.kind !== "cancel" && r.kind !== "change" ? true : active.some((t) => t.id === r.taskId)))
      return r;
    return { kind: "new_work", brief: text };
  }

  /** A group message with no @mention and no Lead in the group: pick the agent whose job fits. */
  async pickAgent(text: string, members: { id: string; role: string; job: string }[]): Promise<string> {
    const r = await this.ask(
      "routing",
      `Pick the one agent who should handle this message. Agents: ${members.map((m) => `${m.id}: ${m.job}`).join("; ")}. Reply {"agent":"<id>"}.`,
      text,
      z.object({ agent: z.string() }),
    );
    if (r && members.some((m) => m.id === r.agent)) return r.agent;
    for (const [role, re] of ROLE_WORDS) {
      const m = members.find((x) => x.role === role);
      if (m && re.test(text)) return m.id;
    }
    return (members.find((m) => m.role === "intake") ?? members[0]!).id;
  }
}
