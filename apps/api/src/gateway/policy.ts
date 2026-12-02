import { type PolicyMode, type Role, roleAtLeast, type ToolPolicy, unreviewedPolicy } from "@opsdeck/shared";
import { eq } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { toolPolicies } from "../db/schema";

export interface ContactFacts {
  smsConsent: boolean;
  optedOut: boolean;
  timezone: string;
}

export interface PolicyLookups {
  contact(value: string): Promise<ContactFacts | null>;
  now(): number;
}

export interface PolicyVerdict {
  mode: PolicyMode;
  minApproverRole: Role;
  reasons: string[]; // why it's blocked or raised, in plain words
}

export async function loadPolicy(db: DbOrTx, tool: string): Promise<ToolPolicy> {
  const [row] = await db.select().from(toolPolicies).where(eq(toolPolicies.tool, tool));
  if (!row) return unreviewedPolicy(tool);
  return {
    tool: row.tool,
    reviewStatus: row.reviewStatus as ToolPolicy["reviewStatus"],
    risk: row.risk as ToolPolicy["risk"],
    mode: row.mode as PolicyMode,
    conditions: row.conditions as ToolPolicy["conditions"],
    minApproverRole: row.minApproverRole as Role,
    protection: row.protection as ToolPolicy["protection"],
  };
}

const at = (input: Record<string, unknown>, path: string): unknown =>
  path
    .split(".")
    .reduce<unknown>(
      (o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined),
      input,
    );

const hourIn = (tz: string, ms: number) =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(ms));

const higher = (a: Role, b: Role): Role => (roleAtLeast(a, b) ? a : b);

/**
 * Evaluate a tool's policy against its input and current data. Run when a call is proposed and
 * again just before it executes, so a wait can't carry a stale verdict (harness rule 6).
 */
export async function evaluatePolicy(
  p: ToolPolicy,
  input: Record<string, unknown>,
  look: PolicyLookups,
): Promise<PolicyVerdict> {
  // An unreviewed tool can never run automatically, whatever its row says.
  let mode: PolicyMode = p.reviewStatus === "unreviewed" && p.mode === "auto" ? "approve" : p.mode;
  let minApproverRole = p.minApproverRole;
  const reasons: string[] = [];
  if (mode === "block") reasons.push("this tool is blocked by policy");

  for (const cond of p.conditions) {
    if (cond.kind === "amount_over") {
      const v = Number(at(input, cond.field));
      if (Number.isFinite(v) && v > cond.threshold) {
        if (cond.minApproverRole) {
          minApproverRole = higher(minApproverRole, cond.minApproverRole);
          reasons.push(`${cond.field} over ${cond.threshold} needs ${cond.minApproverRole}`);
        }
        if (cond.mode === "block") {
          mode = "block";
          reasons.push(`${cond.field} over ${cond.threshold} is blocked`);
        } else if (cond.mode === "approve" && mode === "auto") mode = "approve";
      }
      continue;
    }
    const to = String(at(input, cond.field) ?? "");
    const facts = to ? await look.contact(to) : null;
    if (cond.kind === "consent_required" && !facts?.smsConsent) {
      mode = "block";
      reasons.push(facts ? `no consent on file for ${to}` : `no customer on file for ${to}`);
    }
    if (cond.kind === "opt_out_blocks" && facts?.optedOut) {
      mode = "block";
      reasons.push(`${to} opted out`);
    }
    if (cond.kind === "quiet_hours" && facts) {
      const h = hourIn(facts.timezone, look.now());
      const quiet =
        cond.startHour > cond.endHour
          ? h >= cond.startHour || h < cond.endHour
          : h >= cond.startHour && h < cond.endHour;
      if (quiet) {
        mode = "block";
        reasons.push(`quiet hours in ${facts.timezone} (${cond.startHour}:00 to ${cond.endHour}:00)`);
      }
    }
  }
  return { mode, minApproverRole, reasons };
}
