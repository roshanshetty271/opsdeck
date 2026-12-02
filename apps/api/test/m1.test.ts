/**
 * M1, the safe-resumption slice (PLAN section 9), in mock mode with the real connectors:
 * two cases, one pending approval while another task runs, a crash right after dispatch
 * reconciled with no second submission, an edited draft, a stale approval rejected.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insurance } from "@opsdeck/verticals";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvals, tasks, toolExecutions } from "../src/db/schema";
import { verifyAuditChain } from "../src/harness/audit";
import { createSystem, type System } from "../src/system";
import { makeTestCore, type TestCore } from "./helpers";

let t: TestCore;
let sys: System;

beforeAll(async () => {
  t = await makeTestCore();
  sys = await createSystem({
    db: t.db,
    clock: t.clock,
    vertical: insurance,
    screensDir: join(tmpdir(), "opsdeck-m1-screens"),
    runner: { heartbeatMs: 60_000 },
  });
}, 30_000);
afterAll(async () => {
  await sys.close();
  await t.close();
});

const taskBy = async (agentId: string, caseId: string) =>
  (
    await t.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.agentId, agentId), eq(tasks.caseId, caseId)))
  )[0]!;
const pending = async (taskId: string) =>
  (
    await t.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.taskId, taskId), eq(approvals.status, "pending")))
  )[0]!;
const approve = async (approvalId: string, by = "u-ana") => {
  const revs = await sys.core.approvals.revisions(approvalId);
  const last = revs.at(-1)!;
  return sys.core.approvals.decide(approvalId, by, {
    action: "approve",
    revision: last.revision,
    hash: last.hash,
  });
};

describe("M1: safe resumption", () => {
  it("runs the slice end to end", async () => {
    const { core, runner, loop, stores } = sys;
    const smith = insurance.crm.customers[0]!;
    const lee = insurance.crm.customers[1]!;

    // Case 1: Smith's email. Lead plans; Intake researches; Portal fills the form and asks.
    const c1 = await core.cases.open({
      title: "Smith: add 2024 CR-V",
      contact: { customerId: smith.id, name: smith.name, email: smith.email, phone: smith.phone },
      ownerAgentId: "lead",
      agentIds: [],
    });
    await core.scheduler.createTask({
      agentId: "lead",
      chatId: c1.chatId,
      caseId: c1.id,
      title: "New email from Jordan Smith",
      requestedBy: { kind: "customer", id: smith.id },
      brief: `New email from Jordan Smith (${smith.id}): "${insurance.inbox[0]!.body}"`,
    });
    await runner.drain();

    const t12 = await taskBy("portal", c1.id);
    const t13 = await taskBy("comms", c1.id);
    expect(t12.state).toBe("waiting");
    expect(t12.waitReason).toBe("approval");
    expect(t13.state).toBe("waiting");
    expect(t13.waitReason).toBe("dependency");
    const a12 = await pending(t12.id);
    expect(a12.summary).toContain("+$212/yr");

    // Case 2: Lee's claim (T-21) runs on Portal elsewhere while T-12 waits.
    const c2 = await core.cases.open({
      title: "Lee: fender-bender claim",
      contact: { customerId: lee.id, name: lee.name, email: lee.email, phone: lee.phone },
      ownerAgentId: "phone",
      agentIds: ["portal"],
    });
    const t21 = await core.scheduler.createTask({
      agentId: "portal",
      chatId: c2.chatId,
      caseId: c2.id,
      title: "File Lee's claim",
      requestedBy: { kind: "agent", id: "phone" },
      brief:
        "File a collision claim on policy P-1002 for Sam Lee: low-speed parking lot collision, about $450 of damage.",
    });
    const claimed = await core.scheduler.claimNext("w-other");
    expect(claimed?.id).toBe(t21.id);

    // The approval arrives while Portal is busy: the decision only queues T-12.
    expect((await approve(a12.id)).ok).toBe(true);
    expect((await core.scheduler.get(t12.id))?.state).toBe("queued");
    expect(await core.scheduler.claimNext("w-probe")).toBeNull(); // Portal's slot is taken

    // T-21 works until it needs its own approval, which releases Portal.
    const ctx = { task: claimed!, worker: "w-other" };
    while ((await loop.step(ctx)) === "continue") {}
    expect((await core.scheduler.get(t21.id))?.waitReason).toBe("approval");

    // T-12 reclaims Portal and the chat turn, rebuilds from the approved revision, re-verifies
    // the quote and submits. The worker "dies" right after the dispatch.
    core.gateway.faults.crashAfterDispatch = (tool) => tool === "portal_submit";
    await runner.drain();
    core.gateway.faults.crashAfterDispatch = undefined;
    expect(stores.portal.submissions.filter((s) => s.policyId === "P-1001")).toHaveLength(1);
    expect((await core.scheduler.get(t12.id))?.state).toBe("running"); // dead worker still "holds" it

    // Leases expire; recovery reconciles the unknown write instead of resubmitting.
    t.clock.advance(60_000);
    await runner.drain();
    expect(stores.portal.submissions.filter((s) => s.policyId === "P-1001")).toHaveLength(1);
    const [j12] = await t.db
      .select()
      .from(toolExecutions)
      .where(and(eq(toolExecutions.taskId, t12.id), eq(toolExecutions.tool, "portal_submit")));
    expect(j12).toMatchObject({ status: "succeeded", settledBy: "reconcile" });
    const done12 = (await core.scheduler.get(t12.id))!;
    expect(done12.state).toBe("done");
    expect(done12.result).toMatchObject({ number: "E-5521" });

    // T-13 can now run: Comms drafts the email with E-5521.
    const a13 = await pending(t13.id);
    const rev1 = (await core.approvals.revisions(a13.id))[0]!;
    expect(String(rev1.payload.body)).toContain("E-5521");

    // The approver edits one line (revision 2). Approving stale revision 1 is rejected.
    const edited = {
      ...rev1.payload,
      body: `${String(rev1.payload.body).replace("Best,", "Your new premium starts with your January bill.\n\nBest,")}`,
    };
    expect(
      (
        await core.approvals.decide(a13.id, "u-ana", {
          action: "edit",
          baseRevision: 1,
          payload: edited,
          note: "Mention when it starts",
        })
      ).ok,
    ).toBe(true);
    expect(
      await core.approvals.decide(a13.id, "u-ana", { action: "approve", revision: 1, hash: rev1.hash }),
    ).toMatchObject({ ok: false, code: "stale_revision" });
    expect((await approve(a13.id)).ok).toBe(true);
    await runner.drain();

    // Exactly revision 2 went out; Lead noted it in the CRM and closed the case.
    const sentMail = (stores.mailTransport as unknown as { sent: { text: string; replyTo?: string }[] }).sent;
    expect(sentMail).toHaveLength(1);
    expect(sentMail[0]!.text).toContain("January bill");
    expect(sentMail[0]!.replyTo).toBe(`reply+${c1.id}@opsdeck.local`);
    expect((await core.scheduler.get(t13.id))?.state).toBe("done");
    expect(stores.crm.notes.some((n) => n.customerId === smith.id && n.text.includes("E-5521"))).toBe(true);
    expect((await core.cases.get(c1.id))?.status).toBe("closed");
    const chat = await core.chats.messages(c1.chatId);
    const delivered = chat.filter((m) => m.direction === "to_customer");
    expect(delivered).toHaveLength(1);
    expect(delivered[0]!.parts[0]).toMatchObject({ type: "delivery", channel: "email" });

    // Lee's claim is still waiting for its approval, untouched by everything above.
    expect((await core.scheduler.get(t21.id))?.state).toBe("waiting");
    expect(await verifyAuditChain(t.db)).toBeNull();
  }, 120_000);
});
