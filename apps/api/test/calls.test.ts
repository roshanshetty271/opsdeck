/**
 * Voice (decision 25): a call opens or joins the caller's case, Phone talks without making the
 * caller wait on approvals, its handoffs run while the call goes on, Lead wraps up after, and a
 * caller who finds every line busy can leave a voicemail.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insurance } from "@opsdeck/verticals";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { approvals, messages, tasks } from "../src/db/schema";
import { createSystem, type System } from "../src/system";
import { makeTestCore, type TestCore } from "./helpers";

let t: TestCore;
let sys: System;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  t = await makeTestCore();
  sys = await createSystem({
    db: t.db,
    clock: t.clock,
    vertical: insurance,
    screensDir: join(tmpdir(), "opsdeck-call-screens"),
    runner: { heartbeatMs: 60_000 },
  });
  app = createApp(sys);
}, 30_000);
afterAll(async () => {
  await sys.close();
  await t.close();
});

const post = async (path: string, body: unknown, user = "u-maya") => {
  const r = await app.request(`/api${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-opsdeck-user": user },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const spoken = async (chatId: string) =>
  (await t.db.select().from(messages).where(eq(messages.chatId, chatId)))
    .flatMap((m) => m.parts as { type: string; channel?: string; body?: string }[])
    .filter((p) => p.type === "delivery" && p.channel === "call")
    .map((p) => p.body!);
const approve = async (taskId: string) => {
  const [a] = await t.db
    .select()
    .from(approvals)
    .where(and(eq(approvals.taskId, taskId), eq(approvals.status, "pending")));
  expect(a, `a pending approval on ${taskId}`).toBeTruthy();
  const revs = await sys.core.approvals.revisions(a!.id);
  const last = revs.at(-1)!;
  const r = await sys.core.approvals.decide(a!.id, "u-ana", {
    action: "approve",
    revision: last.revision,
    hash: last.hash,
  });
  expect(r.ok).toBe(true);
};

describe("calls", () => {
  it("takes a claim by phone, files it after approval, texts the number and closes the case", async () => {
    const { core, runner, stores } = sys;
    const lee = insurance.crm.customers.find((c) => c.name === "Sam Lee")!;

    const start = await post("/demo/customer/call", { from: lee.phone });
    expect(start.body.busy).toBe(false);
    const { callId, chatId, caseId, taskId } = start.body as Record<string, string>;
    await runner.drain();
    expect((await spoken(chatId!)).at(-1)).toMatch(/Hi Sam.*P-1002/);
    expect((await core.scheduler.get(taskId!))?.waitReason).toBe("person");

    await post(`/calls/${callId}/say`, {
      text: "Someone backed into my car in the grocery store parking lot yesterday and dented the rear bumper.",
    });
    await runner.drain();
    // Phone answered at once: the caller isn't on hold for the approval.
    expect((await spoken(chatId!)).at(-1)).toMatch(/text with your claim number/);
    const kids = await t.db.select().from(tasks).where(eq(tasks.parentId, taskId!));
    const portal = kids.find((k) => k.agentId === "portal")!;
    const comms = kids.find((k) => k.agentId === "comms")!;
    expect(portal.brief).toContain("P-1002");
    expect(portal.brief).toContain("grocery store parking lot");
    expect(comms.dependsOn).toEqual([portal.id]);

    await post(`/calls/${callId}/say`, { text: "No, that's all. Thanks!" });
    await runner.drain();
    expect((await spoken(chatId!)).at(-1)).toMatch(/goodbye/i);

    expect((await post(`/calls/${callId}/hangup`, {})).body.ok).toBe(true);
    await runner.drain();
    // Phone waits for its teammates before it finishes; nothing is spoken after the hang-up.
    expect((await core.scheduler.get(taskId!))?.state).toBe("waiting");
    const saidBefore = (await spoken(chatId!)).length;

    await approve(portal.id);
    await runner.drain();
    await approve(comms.id);
    await runner.drain();

    expect(
      stores.portal.submissions.filter((s) => s.type === "Claim" && s.policyId === "P-1002"),
    ).toHaveLength(1);
    expect(stores.sms.conversation(lee.phone).some((m) => /CL-\d{5}/.test(m.body))).toBe(true);
    expect((await core.scheduler.get(taskId!))?.state).toBe("done");
    expect(stores.crm.notes.some((n) => n.customerId === lee.id && /Phone call/.test(n.text))).toBe(true);
    expect((await core.cases.get(caseId!))?.status).toBe("closed");
    expect(await spoken(chatId!)).toHaveLength(saidBefore);
  }, 90_000);

  it("offers a voicemail when every line is busy, and the voicemail opens a case", async () => {
    const { runner } = sys;
    const jordan = insurance.crm.customers.find((c) => c.name === "Jordan Smith")!;
    const diego = insurance.crm.customers.find((c) => c.name === "Diego Alvarez")!;

    const first = await post("/demo/customer/call", { from: jordan.phone });
    expect(first.body.busy).toBe(false);
    await runner.drain();
    const second = await post("/demo/customer/call", { from: diego.phone });
    expect(second.body.busy).toBe(true);
    expect(String(second.body.message)).toMatch(/lines are busy/);

    const vm = await post("/calls/voicemail", {
      from: diego.phone,
      body: "Hi, it's Diego. Please call me back about my renewal.",
    });
    expect((vm.body.decision as { action: string }).action).toBe("open");
    await post(`/calls/${first.body.callId}/hangup`, {});
    await runner.drain();
    // The line is free again.
    const third = await post("/demo/customer/call", { from: diego.phone });
    expect(third.body.busy).toBe(false);
    await post(`/calls/${third.body.callId}/hangup`, {});
    await runner.drain();
  }, 90_000);

  it("never says the customer was texted when quiet hours blocked the text", async () => {
    const { core, runner, stores } = sys;
    const lee = insurance.crm.customers.find((c) => c.name === "Sam Lee")!;
    t.clock.advance(14 * 60 * 60 * 1000); // 04:00 UTC: 10 PM in Chicago, inside quiet hours
    const start = await post("/demo/customer/call", { from: lee.phone });
    const { callId, caseId, taskId } = start.body as Record<string, string>;
    await runner.drain();
    await post(`/calls/${callId}/say`, { text: "Someone hit my car outside the library this evening." });
    await runner.drain();
    await post(`/calls/${callId}/hangup`, {});
    await runner.drain();
    const kids = await t.db.select().from(tasks).where(eq(tasks.parentId, taskId!));
    const sent = stores.sms.conversation(lee.phone).length;
    await approve(kids.find((k) => k.agentId === "portal")!.id);
    await runner.drain();

    const comms = await core.scheduler.get(kids.find((k) => k.agentId === "comms")!.id);
    expect(comms?.state).toBe("failed");
    expect(comms?.outcome).toMatch(/quiet hours/);
    expect(stores.sms.conversation(lee.phone)).toHaveLength(sent);
    const phone = await core.scheduler.get(taskId!);
    expect(phone?.outcome).toMatch(/didn't all go through/);
    expect(phone?.outcome).not.toMatch(/has the number/);
    expect((await core.cases.get(caseId!))?.status).toBe("open");
  }, 90_000);

  it("rejects words on a call that has ended", async () => {
    const lee = insurance.crm.customers.find((c) => c.name === "Sam Lee")!;
    const start = await post("/demo/customer/call", { from: lee.phone });
    await post(`/calls/${start.body.callId}/hangup`, {});
    const r = await post(`/calls/${start.body.callId}/say`, { text: "hello?" });
    expect(r.status).toBe(409);
    await sys.runner.drain();
  }, 60_000);
});
