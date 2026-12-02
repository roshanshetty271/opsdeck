import { Agent, ToolPolicy, validatePolicy } from "@opsdeck/shared";
import { describe, expect, it } from "vitest";
import { verticals } from "../src";

describe.each(Object.values(verticals))("$name", (v) => {
  it("has five agents with valid definitions, Lead pinned", () => {
    expect(v.agents.map((a) => a.role)).toEqual(["lead", "intake", "portal", "comms", "phone"]);
    for (const a of v.agents) Agent.parse(a);
    expect(v.agents.find((a) => a.pinned)?.role).toBe("lead");
  });

  it("every policy is valid and every allowlisted tool has a policy", () => {
    for (const p of v.policies) {
      ToolPolicy.parse(p);
      expect(validatePolicy(p)).toEqual([]);
    }
    const covered = new Set(v.policies.map((p) => p.tool));
    for (const a of v.agents) for (const t of a.tools) expect(covered, `${a.id}: ${t}`).toContain(t);
  });

  it("handoff targets name agents on the team", () => {
    const ids = new Set(v.agents.map((a) => a.id));
    for (const a of v.agents) for (const t of a.handoffTargets) expect(ids).toContain(t);
  });

  it("the agent that reads untrusted email can't send or write outside", () => {
    const intake = v.agents.find((a) => a.role === "intake")!;
    const risky = v.policies.filter(
      (p) => p.risk === "external" || p.risk === "write" || p.risk === "destructive",
    );
    for (const p of risky) expect(intake.tools).not.toContain(p.tool);
  });
});
