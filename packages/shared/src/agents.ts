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

/**
 * An agent connected over AG-UI that hasn't passed the check (or hasn't been checked yet) gets
 * chat only: no tools and no handoffs. One that passed starts with read-only tools; an admin
 * grants more.
 */
export const outsideChatOnly = (a: Pick<Agent, "role" | "agui">) =>
  a.role === "outside" && !!a.agui && !a.agui.check?.passed;

/** Admin: add an agent built elsewhere by its AG-UI endpoint. The check runs before it joins. */
export const AddOutsideAgent = z.object({
  name: z.string().trim().min(1).max(40),
  endpoint: z.string().url(),
  job: z.string().trim().min(1).max(120).default("An agent built elsewhere, connected over AG-UI"),
  avatar: z.string().trim().min(1).max(8).default("🛰️"),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#64748b"),
});
export type AddOutsideAgent = z.infer<typeof AddOutsideAgent>;

/** Admin: add a native agent that plays one of the built-in roles with its own name and prompt. */
export const AddAgent = z.object({
  name: z.string().trim().min(1).max(40),
  role: AgentRole.exclude(["lead", "outside"]),
  job: z.string().trim().min(1).max(120),
  avatar: z.string().trim().min(1).max(8),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  instructions: z.string().trim().min(1).max(4000),
});
export type AddAgent = z.infer<typeof AddAgent>;

/** Admin: edit an agent's profile. Every field is optional; the server checks tools and targets exist. */
export const AgentPatch = z
  .object({
    name: z.string().trim().min(1).max(40),
    job: z.string().trim().min(1).max(120),
    avatar: z.string().trim().min(1).max(8),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    instructions: z.string().max(4000),
    tools: z.array(z.string()),
    handoffTargets: z.array(AgentId),
    model: z.string().trim().min(1).nullable(),
  })
  .partial();
export type AgentPatch = z.infer<typeof AgentPatch>;
