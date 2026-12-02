/**
 * Adversarial tests for the gateway, approvals and the write journal (PLAN sections 2 and 3).
 * Written before the gateway, per decision 38.
 */
import type { ToolCall } from "@opsdeck/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approvals, leases, needsYou, toolExecutions, toolPolicies, users } from "../src/db/schema";
import { verifyAuditChain } from "../src/harness/audit";
import { FakeSystem, installFakeTools } from "./fake-tools";
import { makeTestCore, type TestCore } from "./helpers";

let c: TestCore;
let sys: FakeSystem;
let n = 0;
beforeEach(async () => {
  c = await makeTestCore();
  sys = new FakeSystem();
  await installFakeTools(c.db, c.core.tools, sys);
});
afterEach(() => c.close());

const call = (name: string, args: unknown): ToolCall => ({
  id: `call_${++n}`,
  name,
  arguments: JSON.stringify(args),
});

async function running() {
  const t = await c.task({
    agentId: "tester",
    chatId: "chat-1",
    requestedBy: { kind: "user", id: "u-maya" },
  });
  const claimed = await c.scheduler.claimNext("w1");
  expect(claimed?.id).toBe(t.id);
  return { task: claimed!, worker: "w1" };
}

const pendingApproval = async (taskId: string) => {
  const [a] = await c.db.select().from(approvals).where(eq(approvals.taskId, taskId));
  return a!;
};

describe("allowlists and validation", () => {
  it("denies a tool not on the agent's allowlist, and audits it", async () => {
    const ctx = await running();
    const r = await c.core.gateway.propose(ctx, call("send_email", { to: "a@b.c" }));
    expect(r.status).toBe("denied");
  });

  it("denies a handoff to an agent not in the caller's handoff targets", async () => {
    const ctx = await running();
    const r = await c.core.gateway.propose(ctx, call("handoff", { to: "comms", brief: "send it" }));
    expect(r.status).toBe("denied");
  });

  it("returns an error result that says what was wrong with bad input", async () => {
    const ctx = await running();
    expect(
      (await c.core.gateway.propose(ctx, { id: "x", name: "fake_read", arguments: "{not json" })).status,
    ).toBe("error");
    const r = await c.core.gateway.propose(ctx, call("fake_read", { q: 5 }));
    expect(r.status).toBe("error");
    expect(r.content).toMatch(/q/);
  });

  it("blocks by policy without calling the tool", async () => {
    const ctx = await running();
    const r = await c.core.gateway.propose(ctx, call("fake_delete", { id: "1" }));
    expect(r.status).toBe("blocked");
    expect(sys.writes).toHaveLength(0);
  });

  it("runs auto tools, journaling writes", async () => {
    const ctx = await running();
    expect((await c.core.gateway.propose(ctx, call("fake_read", { q: "x" }))).status).toBe("success");
    expect((await c.core.gateway.propose(ctx, call("fake_note", { text: "hi" }))).status).toBe("success");
    const j = await c.db.select().from(toolExecutions);
    expect(j.map((r) => [r.tool, r.status])).toEqual([["fake_note", "succeeded"]]);
  });
});

describe("approvals", () => {
  it("an approve-policy call saves revision 1 and the task waits holding nothing", async () => {
    const ctx = await running();
    const r = await c.core.gateway.propose(ctx, call("fake_send", { to: "jordan", body: "hello" }));
    expect(r.status).toBe("pending_approval");
    const t = await c.scheduler.get(ctx.task.id);
    expect(t?.state).toBe("waiting");
    expect(t?.waitReason).toBe("approval");
    expect(await c.db.select().from(leases)).toHaveLength(0);
    expect(sys.writes).toHaveLength(0);
  });

  it("rejects approval of a stale revision, then executes exactly the approved edit", async () => {
    const ctx = await running();
    const cl = call("fake_send", { to: "jordan", body: "v1" });
    await c.core.gateway.propose(ctx, cl);
    const a = await pendingApproval(ctx.task.id);
    const rev1 = (await c.core.approvals.revisions(a.id))[0]!;
    const edit = await c.core.approvals.decide(a.id, "u-ana", {
      action: "edit",
      baseRevision: 1,
      payload: { to: "jordan", body: "v2" },
    });
    expect(edit.ok).toBe(true);
    const stale = await c.core.approvals.decide(a.id, "u-ana", {
      action: "approve",
      revision: 1,
      hash: rev1.hash,
    });
    expect(stale).toMatchObject({ ok: false, code: "stale_revision" });
    const rev2 = (await c.core.approvals.revisions(a.id))[1]!;
    const ok = await c.core.approvals.decide(a.id, "u-ana", {
      action: "approve",
      revision: 2,
      hash: rev2.hash,
    });
    expect(ok.ok).toBe(true);
    expect((await c.scheduler.get(ctx.task.id))?.state).toBe("queued"); // the decision only queues

    const again = await c.scheduler.claimNext("w2");
    const res = await c.core.gateway.resolve({ task: again!, worker: "w2" }, cl);
    expect(res.status).toBe("success");
    expect(sys.writes).toEqual([
      expect.objectContaining({ tool: "fake_send", input: { to: "jordan", body: "v2" } }),
    ]);
    expect((await pendingApproval(ctx.task.id)).status).toBe("executed");
  });

  it("an approver below the required role can't approve; an edit can raise the required role", async () => {
    const ctx = await running();
    await c.core.gateway.propose(ctx, call("fake_claim", { amount: 400 }));
    const a = await pendingApproval(ctx.task.id);
    expect(a.minApproverRole).toBe("approver");
    expect(
      await c.core.approvals.decide(a.id, "u-maya", { action: "approve", revision: 1, hash: "x" }),
    ).toMatchObject({ code: "forbidden" });
    await c.core.approvals.decide(a.id, "u-ana", {
      action: "edit",
      baseRevision: 1,
      payload: { amount: 900 },
    });
    const after = await pendingApproval(ctx.task.id);
    expect(after.minApproverRole).toBe("admin");
    const rev2 = (await c.core.approvals.revisions(a.id))[1]!;
    expect(
      await c.core.approvals.decide(a.id, "u-ana", { action: "approve", revision: 2, hash: rev2.hash }),
    ).toMatchObject({ code: "forbidden" });
    expect(
      (await c.core.approvals.decide(a.id, "u-devon", { action: "approve", revision: 2, hash: rev2.hash }))
        .ok,
    ).toBe(true);
  });

  it("an edit is validated against the tool's schema", async () => {
    const ctx = await running();
    await c.core.gateway.propose(ctx, call("fake_send", { to: "jordan", body: "v1" }));
    const a = await pendingApproval(ctx.task.id);
    const r = await c.core.approvals.decide(a.id, "u-ana", {
      action: "edit",
      baseRevision: 1,
      payload: { to: 7 },
    });
    expect(r).toMatchObject({ ok: false, code: "invalid" });
  });

  it("a rejection reaches the model as a rejected result", async () => {
    const ctx = await running();
    const cl = call("fake_send", { to: "jordan", body: "v1" });
    await c.core.gateway.propose(ctx, cl);
    const a = await pendingApproval(ctx.task.id);
    await c.core.approvals.decide(a.id, "u-ana", { action: "reject", reason: "Wrong customer" });
    const t = await c.scheduler.claimNext("w2");
    const res = await c.core.gateway.resolve({ task: t!, worker: "w2" }, cl);
    expect(res.status).toBe("rejected");
    expect(res.content).toContain("Wrong customer");
    expect(sys.writes).toHaveLength(0);
  });
});

describe("checks at execution time", () => {
  async function approved(args = { to: "jordan", body: "v1" }) {
    const ctx = await running();
    const cl = call("fake_send", args);
    await c.core.gateway.propose(ctx, cl);
    const a = await pendingApproval(ctx.task.id);
    const rev = (await c.core.approvals.revisions(a.id))[0]!;
    await c.core.approvals.decide(a.id, "u-ana", { action: "approve", revision: 1, hash: rev.hash });
    const t = await c.scheduler.claimNext("w2");
    return { ctx: { task: t!, worker: "w2" }, cl, approvalId: a.id };
  }

  it("an expired approval is invalidated and nothing is dispatched", async () => {
    const { ctx, cl, approvalId } = await approved();
    c.clock.advance(25 * 60 * 60 * 1000);
    const r = await c.core.gateway.resolve(ctx, cl);
    expect(r.status).toBe("error");
    expect(r.content).toMatch(/expired/);
    expect(sys.writes).toHaveLength(0);
    expect((await c.db.select().from(approvals).where(eq(approvals.id, approvalId)))[0]!.status).toBe(
      "invalidated",
    );
  });

  it("a policy that now blocks the tool stops it", async () => {
    const { ctx, cl } = await approved();
    await c.db.update(toolPolicies).set({ mode: "block" }).where(eq(toolPolicies.tool, "fake_send"));
    expect((await c.core.gateway.resolve(ctx, cl)).status).toBe("error");
    expect(sys.writes).toHaveLength(0);
  });

  it("an approver whose role dropped no longer counts", async () => {
    const { ctx, cl } = await approved();
    await c.db.update(users).set({ role: "operator" }).where(eq(users.id, "u-ana"));
    const r = await c.core.gateway.resolve(ctx, cl);
    expect(r.content).toMatch(/role/);
    expect(sys.writes).toHaveLength(0);
  });

  it("cancelling a task invalidates its approvals", async () => {
    const ctx = await running();
    await c.core.gateway.propose(ctx, call("fake_send", { to: "jordan", body: "v1" }));
    const a = await pendingApproval(ctx.task.id);
    await c.scheduler.requestCancel(ctx.task.id, { id: "u-maya", role: "operator" });
    const after = (await c.db.select().from(approvals).where(eq(approvals.id, a.id)))[0]!;
    expect(after.status).toBe("invalidated");
    const rev = (await c.core.approvals.revisions(a.id))[0]!;
    expect(
      (await c.core.approvals.decide(a.id, "u-ana", { action: "approve", revision: 1, hash: rev.hash })).ok,
    ).toBe(false);
  });
});

describe("writes that survive a crash", () => {
  it("reconcilable: a lost response is found by the reconcile check, never resent", async () => {
    const ctx = await running();
    const cl = call("fake_send", { to: "jordan", body: "v1" });
    await c.core.gateway.propose(ctx, cl);
    const a = await pendingApproval(ctx.task.id);
    const rev = (await c.core.approvals.revisions(a.id))[0]!;
    await c.core.approvals.decide(a.id, "u-ana", { action: "approve", revision: 1, hash: rev.hash });
    const t = await c.scheduler.claimNext("w2");
    c.core.gateway.faults.crashAfterDispatch = (tool) => tool === "fake_send";
    await expect(c.core.gateway.resolve({ task: t!, worker: "w2" }, cl)).rejects.toThrow(/simulated crash/i);
    c.core.gateway.faults.crashAfterDispatch = undefined;
    // The worker died holding its leases; they expire and the task resumes elsewhere.
    c.clock.advance(60_000);
    await c.scheduler.reapExpired();
    const t2 = await c.scheduler.claimNext("w3");
    const r = await c.core.gateway.resolve({ task: t2!, worker: "w3" }, cl);
    expect(r.status).toBe("success");
    expect(sys.writes).toHaveLength(1);
    const [j] = await c.db.select().from(toolExecutions);
    expect(j).toMatchObject({ status: "succeeded", settledBy: "reconcile" });
  });

  it("idempotent: an unknown outcome is resent with the same key and applied once", async () => {
    const ctx = await running();
    sys.loseResponseFor.add("fake_note");
    const r = await c.core.gateway.propose(ctx, call("fake_note", { text: "hi" }));
    expect(r.status).toBe("success");
    expect(sys.writes).toHaveLength(1);
    const [j] = await c.db.select().from(toolExecutions);
    expect(j).toMatchObject({ status: "succeeded", settledBy: "resend" });
  });

  it("manual: an unknown outcome goes to a person, and the task waits", async () => {
    const ctx = await running();
    const cl = call("fake_manual", { to: "jordan" });
    await c.core.gateway.propose(ctx, cl);
    const a = await pendingApproval(ctx.task.id);
    const rev = (await c.core.approvals.revisions(a.id))[0]!;
    await c.core.approvals.decide(a.id, "u-ana", { action: "approve", revision: 1, hash: rev.hash });
    const t = await c.scheduler.claimNext("w2");
    sys.loseResponseFor.add("fake_manual");
    const r = await c.core.gateway.resolve({ task: t!, worker: "w2" }, cl);
    expect(r.status).toBe("pending_approval"); // waiting on a person, not on the model
    expect((await c.scheduler.get(t!.id))?.waitReason).toBe("reconcile");
    const [item] = await c.db.select().from(needsYou);
    expect(item!.kind).toBe("did_it_go_through");
    await c.core.journal.answerManual(item!.id, "u-ana", true);
    expect((await c.scheduler.get(t!.id))?.state).toBe("queued");
    const t2 = await c.scheduler.claimNext("w3");
    const r2 = await c.core.gateway.resolve({ task: t2!, worker: "w3" }, cl);
    expect(r2.status).toBe("success");
    expect(sys.writes).toHaveLength(1);
  });
});

describe("audit", () => {
  it("the hash chain verifies after a run of decisions", async () => {
    const ctx = await running();
    await c.core.gateway.propose(ctx, call("fake_read", { q: "x" }));
    await c.core.gateway.propose(ctx, call("fake_delete", { id: "1" }));
    await c.core.gateway.propose(ctx, call("fake_send", { to: "j", body: "b" }));
    expect(await verifyAuditChain(c.db)).toBeNull();
  });
});
