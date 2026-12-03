import { clip } from "../lib/text";

/** How this vertical's portal names a filing: a claim, a prior authorization, a court filing. */
export interface FilingWords {
  type: string; // "Claim"
  amount: string; // "Estimated amount ($)"
}

/** One line for an approval card, so the approver sees what will happen in plain words. */
export function summarize(
  tool: string,
  p: Record<string, unknown>,
  filing: FilingWords = { type: "Claim", amount: "Estimated amount ($)" },
): string {
  const s = (v: unknown) => String(v ?? "");
  switch (tool) {
    case "portal_submit": {
      const v = (p.vehicle ?? {}) as Record<string, unknown>;
      const change = Number(p.expected_premium_change);
      return `Submit endorsement on ${s(p.policy_id)}: add ${s(v.year)} ${s(v.make)} ${s(v.model)}, ${change >= 0 ? "+" : ""}$${change}/yr`;
    }
    case "portal_file_claim": {
      const amount =
        filing.type === "Claim" ? "estimate" : filing.amount.replace(/\s*\(\$\)$/, "").toLowerCase();
      return `File ${filing.type.toLowerCase()} on ${s(p.policy_id)}: ${clip(s(p.description), 80)}${p.estimated_amount ? ` ($${s(p.estimated_amount)} ${amount})` : ""}`;
    }
    case "send_email":
      return `Email ${s(p.to)}: "${s(p.subject)}"`;
    case "send_sms":
      return `Text ${s(p.to)}: "${clip(s(p.body), 70)}"`;
    case "update_customer":
      return `Update ${s(p.customer_id)}: ${Object.keys((p.changes as object) ?? {}).join(", ")}`;
    default:
      return `${tool}(${JSON.stringify(p).slice(0, 90)})`;
  }
}

/** Facts the approver saw that execution must re-verify (the quote, for a portal submit). */
export function verifyFacts(tool: string, p: Record<string, unknown>): Record<string, unknown> | null {
  if (tool === "portal_submit") return { premiumChange: p.expected_premium_change };
  return null;
}
