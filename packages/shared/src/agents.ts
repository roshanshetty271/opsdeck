import { z } from "zod";
import { AgentId } from "./ids";

/** Every vertical has the same five roles, with its own names and prompts. */
export const AgentRole = z.enum(["lead", "intake", "portal", "comms", "phone", "outside"]);
export type AgentRole = z.infer<typeof AgentRole>;

export const AgentStatus = z.enum(["idle", "working", "waiting", "on_call", "offline"]);
export type AgentStatus = z.infer<typeof AgentStatus>;

export const AguiCheck = z.object({
  checkedAt: z.string(),
  passed: z.boolean(),
  continuation: z.enum(["thread_state", "replay", "unknown"]),
  items: z.array(
    z.object({ name: z.string(), required: z.boolean(), passed: z.boolean(), detail: z.string() }),
  ),
});
export type AguiCheck = z.infer<typeof AguiCheck>;

export const Agent = z.object({
  id: AgentId,
  role: AgentRole,
  name: z.string(),
  job: z.string(), // one line: "Works the carrier portal in its own browser"
  avatar: z.string(), // emoji or image URL
  color: z.string(), // accent for bubbles and the sidebar
  instructions: z.string(),
  tools: z.array(z.string()), // allowlist; handoff targets are listed separately
  handoffTargets: z.array(AgentId),
  capacity: z.number().int().positive(), // Portal: browsers; Phone: lines
  model: z.string().nullable(), // per-agent override
  pinned: z.boolean(), // Lead is pinned like a chief of staff
  agui: z.object({ endpoint: z.string().url(), check: AguiCheck.nullable() }).nullable(),
});
export type Agent = z.infer<typeof Agent>;

/** Least privilege: the gateway checks a handoff's target against the caller's allowlist. */
export const mayHandOff = (from: Pick<Agent, "handoffTargets">, to: string) =>
  from.handoffTargets.includes(to);
