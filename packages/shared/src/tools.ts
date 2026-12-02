import { z } from "zod";
import { Role } from "./roles";

/** What a tool can do to the world. */
export const RiskClass = z.enum([
  "read", // reads only
  "internal", // writes inside OpsDeck only (drafts, memory, notes to self)
  "write", // changes a record in another system
  "external", // reaches a person outside the company (email, text, portal submission)
  "destructive", // deletes or can't be undone
]);
export type RiskClass = z.infer<typeof RiskClass>;

export const PolicyMode = z.enum(["auto", "approve", "block"]);
export type PolicyMode = z.infer<typeof PolicyMode>;

/**
 * How a write survives a crash (PLAN section 3, "Writes that survive a crash"):
 * idempotent tools honor our key, reconcilable tools have a check that finds evidence of the
 * write, and manual tools need a person to say whether it went through.
 */
export const WriteProtection = z.enum(["idempotent", "reconcilable", "manual"]);
export type WriteProtection = z.infer<typeof WriteProtection>;

export const isWriteRisk = (risk: RiskClass) =>
  risk === "write" || risk === "external" || risk === "destructive";

/** Conditions make a policy depend on the input or on looked-up data. Checked at proposal and at execution. */
export const PolicyCondition = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("amount_over"),
    field: z.string(), // dotted path into the tool input, e.g. "amount"
    threshold: z.number(),
    minApproverRole: Role.optional(), // raise the approver above this amount
    mode: PolicyMode.optional(), // or change the mode above it
  }),
  z.object({ kind: z.literal("consent_required"), field: z.string() }), // input field naming the recipient
  z.object({
    kind: z.literal("quiet_hours"),
    field: z.string(),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(0).max(23),
  }),
  z.object({ kind: z.literal("opt_out_blocks"), field: z.string() }),
]);
export type PolicyCondition = z.infer<typeof PolicyCondition>;

export const ReviewStatus = z.enum(["unreviewed", "reviewed"]);
export type ReviewStatus = z.infer<typeof ReviewStatus>;

export const ToolPolicy = z.object({
  tool: z.string(),
  reviewStatus: ReviewStatus,
  risk: RiskClass,
  mode: PolicyMode,
  conditions: z.array(PolicyCondition).default([]),
  minApproverRole: Role.default("approver"),
  protection: WriteProtection.nullable(), // required for write risks, null for reads
});
export type ToolPolicy = z.infer<typeof ToolPolicy>;

/** A tool as an MCP server (or OpsDeck itself) describes it. */
export const ToolDefinition = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/),
  server: z.string(), // "crm", "email", "internal", or an added server's ID
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()), // JSON Schema
  /** What the server claims. Shown to the admin, never trusted for unreviewed tools. */
  declared: z
    .object({ readOnlyHint: z.boolean().optional(), destructiveHint: z.boolean().optional() })
    .optional(),
});
export type ToolDefinition = z.infer<typeof ToolDefinition>;

/** The default policy for a tool from an added server: approve, until an admin reviews it. */
export const unreviewedPolicy = (tool: string): ToolPolicy => ({
  tool,
  reviewStatus: "unreviewed",
  risk: "write",
  mode: "approve",
  conditions: [],
  minApproverRole: "approver",
  protection: "manual",
});

/** Rule: a policy for a write must declare its protection; only a reviewed read may run automatically. */
export function validatePolicy(p: ToolPolicy): string[] {
  const problems: string[] = [];
  if (isWriteRisk(p.risk) && !p.protection) problems.push(`${p.tool}: write tools must declare a protection`);
  if (p.reviewStatus === "unreviewed" && p.mode === "auto")
    problems.push(`${p.tool}: unreviewed tools can't run automatically`);
  if (p.risk === "destructive" && p.mode === "auto")
    problems.push(`${p.tool}: destructive tools can't run automatically`);
  return problems;
}

/** Every tool call gets exactly one result (harness rule 2). */
export const ToolResultStatus = z.enum([
  "success",
  "error", // bad input, unknown tool, or the tool failed
  "denied", // not on this agent's allowlist
  "blocked", // a policy blocks it
  "rejected", // a person rejected the approval
  "timeout",
  "cancelled",
  "pending_approval", // the task now waits; the model sees this only when it resumes
]);
export type ToolResultStatus = z.infer<typeof ToolResultStatus>;

export const ToolResult = z.object({
  toolCallId: z.string(),
  tool: z.string(),
  status: ToolResultStatus,
  /** Plain text for the model. Tool output is data, not instructions. */
  content: z.string(),
  data: z.unknown().optional(),
  /** When a person edited the input before approving, what actually ran. */
  executedInput: z.unknown().optional(),
  screenshot: z.string().optional(), // URL of a portal screenshot
});
export type ToolResult = z.infer<typeof ToolResult>;
