/**
 * When a person rejects an agent's action, the work that depended on it must stop: no
 * confirmation email for an endorsement that was never submitted, no CRM note, no closed case.
 * And a claim is filed on the customer's own policy, in their words, without an invented estimate.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insurance } from "@opsdeck/verticals";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvals, tasks } from "../src/db/schema";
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
    screensDir: join(tmpdir(), "opsdeck-rejection-screens"),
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
  )[0];
const pending = async (taskId: string) =>
  (
    await t.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.taskId, taskId), eq(approvals.status, "pending")))
  )[0]!;

describe("rejections stop dependent work", () => {
  it("sends no confirmation when the endorsement is rejected", async () => {
    const { core, runner, stores } = sys;
    const priya = insurance.crm.customers.find((c) => c.name === "Priya Patel")!;
    const kase = await core.cases.open({
      title: "Patel: Adding my new car",
      contact: { customerId: priya.id, name: priya.name, email: priya.email, phone: priya.phone },
      ownerAgentId: "lead",
      agentIds: [],
    });
    await core.scheduler.createTask({
      agentId: "lead",
      chatId: kase.chatId,
      caseId: kase.id,
      title: `New email from ${priya.name}`,
      requestedBy: { kind: "customer", id: priya.id },
      brief: `New email from ${priya.name} (${priya.id}): "I just bought a 2023 Toyota RAV4, VIN 2T3P1RFV8PW123456. Can you add it to my policy?"`,
    });
    await runner.drain();

    // The plan is for Priya, not a canned customer.
    const portal = (await taskBy("portal", kase.id))!;
    const comms = (await taskBy("comms", kase.id))!;
    expect(portal.brief).toContain(priya.policies[0]!);
    expect(comms.brief).toContain(priya.email!);
    expect(comms.brief).not.toContain("jordan");

    const a = await pending(portal.id);
    expect(
      (await core.approvals.decide(a.id, "u-ana", { action: "reject", reason: "She's keeping her old car" }))
        .ok,
    ).toBe(true);
    await runner.drain();

    expect((await core.scheduler.get(portal.id))?.state).toBe("failed");
    expect((await core.scheduler.get(comms.id))?.state).toBe("failed");
    expect(stores.portal.submissions).toHaveLength(0);
    expect((stores.mailTransport as unknown as { sent: unknown[] }).sent).toHaveLength(0);
    expect(stores.crm.notes.filter((n) => n.customerId === priya.id)).toHaveLength(0);
    expect((await core.cases.get(kase.id))?.status).toBe("open");
    const pendingEmails = await t.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.tool, "send_email"), eq(approvals.status, "pending")));
    expect(pendingEmails).toHaveLength(0);
  }, 60_000);

  it("files a claim on the customer's own policy, in their words, without inventing an estimate", async () => {
    const { core, runner } = sys;
    const lee = insurance.crm.customers.find((c) => c.name === "Sam Lee")!;
    const kase = await core.cases.open({
      title: "Lee: Someone rear-ended me this morning on I-90",
      contact: { customerId: lee.id, name: lee.name, email: lee.email, phone: lee.phone },
      ownerAgentId: "lead",
      agentIds: [],
    });
    await core.scheduler.createTask({
      agentId: "lead",
      chatId: kase.chatId,
      caseId: kase.id,
      title: `New text from ${lee.name}`,
      requestedBy: { kind: "customer", id: lee.id },
      brief: `New text from ${lee.name} (${lee.id}): "Hi, someone rear-ended me this morning on I-90. Nobody hurt. I need to file a claim."`,
    });
    await runner.drain();

    const portal = (await taskBy("portal", kase.id))!;
    const a = await pending(portal.id);
    const [rev] = await core.approvals.revisions(a.id);
    expect(rev!.payload.policy_id).toBe(lee.policies[0]);
    expect(String(rev!.payload.description)).toContain("rear-ended me this morning on I-90");
    expect(rev!.payload).not.toHaveProperty("estimated_amount");
    expect(a.summary).not.toContain("estimate");
  }, 60_000);
});
