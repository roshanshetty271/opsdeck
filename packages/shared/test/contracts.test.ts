import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AddAgent,
  AddOutsideAgent,
  Agent,
  AgentPatch,
  Approval,
  ApprovalDecision,
  ApprovalRevision,
  approvalMachine,
  Case,
  Chat,
  canonicalJson,
  caseFromReplyAddress,
  directionFor,
  idempotencyKey,
  JournalEntry,
  journalMachine,
  Message,
  mayHandOff,
  outsideChatOnly,
  payloadHash,
  RunEvent,
  replyAddress,
  resolveStop,
  roleAtLeast,
  Task,
  taskMachine,
  unknownWritePlan,
  unreviewedPolicy,
  validatePolicy,
} from "../src/index";

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "../fixtures", name), "utf8"));

describe("fixtures parse against the contracts", () => {
  it.each([
    ["agents.insurance.json", z.array(Agent)],
    ["chats.json", z.array(Chat)],
    ["cases.json", z.array(Case)],
    ["tasks.json", z.array(Task)],
    ["journal.json", z.array(JournalEntry)],
    ["messages.json", z.array(Message)],
    ["events.insurance-demo.json", z.array(RunEvent)],
  ] as const)("%s", (name, schema) => {
    const result = schema.safeParse(fixture(name));
    if (!result.success) throw new Error(z.prettifyError(result.error));
  });

  it("approvals and revisions", () => {
    const { approvals, revisions } = fixture("approvals.json");
    z.array(Approval).parse(approvals);
    z.array(ApprovalRevision).parse(revisions);
  });

  it("event sequence numbers strictly increase", () => {
    const seqs = fixture("events.insurance-demo.json").map((e: { seq: number }) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
  });
});

describe("approve what you saw", () => {
  it("revision hashes in the fixtures match their payloads", async () => {
    const { revisions } = fixture("approvals.json");
    for (const r of revisions) expect(await payloadHash(r.payload)).toBe(r.hash);
  });

  it("canonical JSON ignores key order and undefined", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] }, z: undefined })).toBe(
      '{"a":{"c":[3,{"e":0,"f":1}],"d":2},"b":1}',
    );
  });

  it("an edit changes the hash", async () => {
    expect(await payloadHash({ body: "a" })).not.toBe(await payloadHash({ body: "b" }));
  });

  it("an approval decision must name a revision and hash", () => {
    expect(ApprovalDecision.safeParse({ action: "approve" }).success).toBe(false);
    expect(ApprovalDecision.safeParse({ action: "approve", revision: 2, hash: "abc" }).success).toBe(true);
    expect(ApprovalDecision.safeParse({ action: "reject", reason: "" }).success).toBe(false);
  });

  it("idempotency keys are stable and depend on the revision", async () => {
    const a = await idempotencyKey("T-12", "call_1", "h1");
    expect(await idempotencyKey("T-12", "call_1", "h1")).toBe(a);
    expect(await idempotencyKey("T-12", "call_1", "h2")).not.toBe(a);
  });
});

describe("state machines", () => {
  it("tasks: waits release and resume through queued", () => {
    expect(taskMachine.can("waiting", "queued")).toBe(true);
    expect(taskMachine.can("waiting", "running")).toBe(false); // must re-claim leases via queued
    expect(taskMachine.can("done", "queued")).toBe(false);
    expect(taskMachine.isTerminal("cancelled")).toBe(true);
    expect(() => taskMachine.assert("failed", "running")).toThrow(/cannot go from failed to running/);
  });

  it("approvals: decided approvals never come back", () => {
    expect(approvalMachine.can("rejected", "approved")).toBe(false);
    expect(approvalMachine.can("invalidated", "approved")).toBe(false);
    expect(approvalMachine.can("approved", "executed")).toBe(true);
  });

  it("journal: unknown writes only retry through dispatching", () => {
    expect(journalMachine.can("dispatching", "unknown")).toBe(true);
    expect(journalMachine.can("succeeded", "dispatching")).toBe(false);
    expect(unknownWritePlan("idempotent")).toBe("resend");
    expect(unknownWritePlan("reconcilable")).toBe("reconcile");
    expect(unknownWritePlan("manual")).toBe("ask_person");
  });
});

describe("rules", () => {
  it("only ingestion and send tools set customer-facing directions", () => {
    expect(directionFor("ingest")).toBe("from_customer");
    expect(directionFor("send_tool")).toBe("to_customer");
    expect(directionFor("agent")).toBe("internal");
    expect(directionFor("user")).toBe("internal");
  });

  it("stop never guesses", () => {
    expect(resolveStop(["T-21"])).toEqual({ kind: "cancel", taskId: "T-21" });
    expect(resolveStop(["T-12", "T-21"]).kind).toBe("ask");
    expect(resolveStop(["T-12", "T-21"], "T-12")).toEqual({ kind: "cancel", taskId: "T-12" });
    expect(resolveStop([]).kind).toBe("ask");
  });

  it("group chats hold two to six agents; direct chats one", () => {
    const base = { id: "g", title: "g", caseId: null, createdAt: "2026-12-02T14:00:00.000Z" };
    const agents = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ kind: "agent" as const, id: `a${i}` }));
    expect(Chat.safeParse({ ...base, kind: "group", members: agents(1) }).success).toBe(false);
    expect(Chat.safeParse({ ...base, kind: "group", members: agents(2) }).success).toBe(true);
    expect(Chat.safeParse({ ...base, kind: "group", members: agents(7) }).success).toBe(false);
    expect(Chat.safeParse({ ...base, kind: "direct", members: agents(2) }).success).toBe(false);
  });

  it("handoff targets are allowlisted per agent", () => {
    const agents = z.array(Agent).parse(fixture("agents.insurance.json"));
    const intake = agents.find((a) => a.id === "intake")!;
    const portal = agents.find((a) => a.id === "portal")!;
    expect(mayHandOff(intake, "portal")).toBe(true);
    expect(mayHandOff(intake, "lead")).toBe(false);
    expect(mayHandOff(portal, "comms")).toBe(false);
  });

  it("tools from added servers start as approve and can't run automatically unreviewed", () => {
    const p = unreviewedPolicy("crm_custom_export");
    expect(p.mode).toBe("approve");
    expect(validatePolicy(p)).toEqual([]);
    expect(validatePolicy({ ...p, mode: "auto" })).toHaveLength(1);
    expect(validatePolicy({ ...p, protection: null })).toHaveLength(1);
  });

  it("case-tagged reply addresses round-trip", () => {
    expect(caseFromReplyAddress(replyAddress("C-7", "opsdeck.local"))).toBe("C-7");
    expect(caseFromReplyAddress("someone@example.com")).toBeNull();
    expect(caseFromReplyAddress(null)).toBeNull();
  });

  it("roles are ordered", () => {
    expect(roleAtLeast("admin", "approver")).toBe(true);
    expect(roleAtLeast("operator", "approver")).toBe(false);
  });
});

describe("outside agents", () => {
  const base = { role: "outside" as const };
  const check = (passed: boolean) => ({
    checkedAt: "2026-12-02T00:00:00.000Z",
    passed,
    continuation: "replay" as const,
    items: [],
  });
  it("get chat only until they pass the AG-UI check", () => {
    expect(outsideChatOnly({ ...base, agui: null })).toBe(false); // not connected over AG-UI
    expect(outsideChatOnly({ ...base, agui: { endpoint: "http://x.test/agent", check: null } })).toBe(true);
    expect(outsideChatOnly({ ...base, agui: { endpoint: "http://x.test/agent", check: check(false) } })).toBe(
      true,
    );
    expect(outsideChatOnly({ ...base, agui: { endpoint: "http://x.test/agent", check: check(true) } })).toBe(
      false,
    );
    expect(outsideChatOnly({ role: "comms", agui: null })).toBe(false);
  });
  it("validates add and edit requests", () => {
    expect(
      AddOutsideAgent.parse({ name: "Echo", endpoint: "http://localhost:4300/agent" }).avatar,
    ).toBeTruthy();
    expect(AddOutsideAgent.safeParse({ name: "Echo", endpoint: "not a url" }).success).toBe(false);
    expect(
      AddAgent.safeParse({
        name: "X",
        role: "lead",
        job: "j",
        avatar: "a",
        color: "#000000",
        instructions: "i",
      }).success,
    ).toBe(false);
    expect(AgentPatch.safeParse({ handoffTargets: ["Not A Slug"] }).success).toBe(false);
    expect(AgentPatch.parse({ model: null })).toEqual({ model: null });
  });
});
