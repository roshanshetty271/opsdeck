/**
 * Adversarial tests for the scheduler (PLAN section 3, "What a running task holds"). Written
 * before the scheduler, per decision 38.
 */
import { LEASE_TTL_MS } from "@opsdeck/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { leases, tasks } from "../src/db/schema";
import { makeTestCore, type TestCore } from "./helpers";

let c: TestCore;
beforeEach(async () => {
  c = await makeTestCore();
});
afterEach(() => c.close());

const leaseRows = () => c.db.select().from(leases);
const state = async (id: string) => (await c.db.select().from(tasks).where(eq(tasks.id, id)))[0]!;

describe("both leases or neither", () => {
  it("never holds a slot while waiting for a chat turn, or the reverse", async () => {
    const a = await c.task({ agentId: "portal", chatId: "case-1" });
    const b = await c.task({ agentId: "portal", chatId: "case-2" }); // Portal busy
    const d = await c.task({ agentId: "comms", chatId: "case-1" }); // chat turn busy
    expect((await c.scheduler.claimNext("w1"))?.id).toBe(a.id);
    expect(await c.scheduler.claimNext("w1")).toBeNull();
    const rows = await leaseRows();
    expect(rows.map((r) => `${r.kind}:${r.resource}:${r.taskId}`).sort()).toEqual([
      `agent_slot:portal:${a.id}`,
      `chat_turn:case-1:${a.id}`,
    ]);
    expect((await state(b.id)).state).toBe("queued");
    expect((await state(d.id)).state).toBe("queued");
  });

  it("a wait releases both, so other work proceeds", async () => {
    const a = await c.task({ agentId: "portal", chatId: "case-1" });
    const b = await c.task({ agentId: "portal", chatId: "case-2" });
    const d = await c.task({ agentId: "comms", chatId: "case-1" });
    await c.scheduler.claimNext("w1");
    await c.scheduler.wait(a.id, "approval", "A-1");
    expect(await leaseRows()).toHaveLength(0);
    const next = [await c.scheduler.claimNext("w1"), await c.scheduler.claimNext("w1")]
      .map((t) => t?.id)
      .sort();
    expect(next).toEqual([b.id, d.id].sort());
  });

  it("capacity above one runs that many at once, in different chats", async () => {
    await c.setCapacity("portal", 2);
    const a = await c.task({ agentId: "portal", chatId: "case-1" });
    const b = await c.task({ agentId: "portal", chatId: "case-2" });
    const d = await c.task({ agentId: "portal", chatId: "case-3" });
    const got = [
      await c.scheduler.claimNext("w1"),
      await c.scheduler.claimNext("w1"),
      await c.scheduler.claimNext("w1"),
    ];
    expect(got.map((t) => t?.id ?? null)).toEqual([a.id, b.id, null]);
    expect((await state(d.id)).state).toBe("queued");
  });

  it("parallel claimers never double-claim or exceed capacity", async () => {
    await c.setCapacity("portal", 2);
    for (let i = 0; i < 12; i++) await c.task({ agentId: i % 2 ? "portal" : "comms", chatId: `case-${i}` });
    const claimed = (
      await Promise.all(Array.from({ length: 20 }, (_, i) => c.scheduler.claimNext(`w${i}`)))
    ).filter(Boolean);
    const ids = claimed.map((t) => t!.id);
    expect(new Set(ids).size).toBe(ids.length);
    const slots = (await leaseRows()).filter((r) => r.kind === "agent_slot");
    expect(slots.filter((r) => r.resource === "portal").length).toBeLessThanOrEqual(2);
    expect(slots.filter((r) => r.resource === "comms").length).toBeLessThanOrEqual(1);
    expect(claimed).toHaveLength(3);
  });
});

describe("handoffs and order", () => {
  it("a parent waiting on its child frees the chat turn for the child", async () => {
    const parent = await c.task({ agentId: "lead", chatId: "case-1" });
    await c.scheduler.claimNext("w1");
    const child = await c.task({ agentId: "portal", chatId: "case-1", parentId: parent.id });
    await c.scheduler.wait(parent.id, "child", child.id);
    expect((await c.scheduler.claimNext("w1"))?.id).toBe(child.id);
    await c.scheduler.finish(child.id, { outcome: "done", result: { confirmation: "E-5521" } });
    expect((await state(parent.id)).state).toBe("queued");
  });

  it("resuming tasks go first, then priority, then arrival", async () => {
    const low = await c.task({ agentId: "comms", chatId: "case-1", priority: 0 });
    const high = await c.task({ agentId: "comms", chatId: "case-2", priority: 5 });
    const later = await c.task({ agentId: "comms", chatId: "case-3" });
    await c.scheduler.claimNext("w1"); // takes `high`
    await c.scheduler.wait(high.id, "approval", "A-9");
    const r = await c.scheduler.claimNext("w1"); // same priority: earliest arrival
    expect(r?.id).toBe(low.id);
    await c.scheduler.wait(low.id, "person", "q");
    await c.scheduler.wake(high.id);
    expect((await c.scheduler.claimNext("w1"))?.id).toBe(high.id); // resuming beats the queued `later`
    expect((await state(later.id)).state).toBe("queued");
  });
});

describe("leases expire", () => {
  it("an expired lease puts the task back in the queue to resume from saved state", async () => {
    const a = await c.task({ agentId: "portal", chatId: "case-1" });
    await c.scheduler.claimNext("w1");
    c.clock.advance(LEASE_TTL_MS - 1000);
    await c.scheduler.heartbeat(a.id, "w1");
    c.clock.advance(LEASE_TTL_MS - 1000);
    expect(await c.scheduler.reapExpired()).toEqual([]); // the heartbeat kept it alive
    c.clock.advance(5_000);
    expect(await c.scheduler.reapExpired()).toEqual([a.id]);
    const t = await state(a.id);
    expect(t.state).toBe("queued");
    expect(t.resuming).toBe(true);
    expect(await leaseRows()).toHaveLength(0);
  });
});

describe("dependencies", () => {
  it("a dependent waits until its dependency is done, and fails if it fails", async () => {
    const t12 = await c.task({ agentId: "portal", chatId: "case-1" });
    const t13 = await c.task({ agentId: "comms", chatId: "case-1", dependsOn: [t12.id] });
    expect((await state(t13.id)).state).toBe("waiting");
    await c.scheduler.claimNext("w1");
    await c.scheduler.finish(t12.id, { outcome: "done", result: { confirmation: "E-5521" } });
    expect((await state(t13.id)).state).toBe("queued");
    expect((await c.scheduler.claimNext("w1"))?.id).toBe(t13.id);
    await c.scheduler.finish(t13.id, { outcome: "sent" });

    const a = await c.task({ agentId: "portal", chatId: "case-2" });
    const b = await c.task({ agentId: "comms", chatId: "case-2", dependsOn: [a.id] });
    expect((await c.scheduler.claimNext("w1"))?.id).toBe(a.id);
    await c.scheduler.fail(a.id, "portal down");
    const bt = await state(b.id);
    expect(bt.state).toBe("failed");
    expect(bt.outcome).toMatch(/dependency/i);
  });
});

describe("cancellation", () => {
  it("stops queued and waiting tasks at once, cascades to children, and marks running ones for their next step", async () => {
    const parent = await c.task({
      agentId: "lead",
      chatId: "case-1",
      requestedBy: { kind: "user", id: "u-maya" },
    });
    await c.scheduler.claimNext("w1");
    const child = await c.task({ agentId: "portal", chatId: "case-1", parentId: parent.id });
    await c.scheduler.wait(parent.id, "child", child.id);
    await c.scheduler.claimNext("w1"); // child running
    const res = await c.scheduler.requestCancel(parent.id, { id: "u-maya", role: "operator" });
    expect(res.ok).toBe(true);
    expect((await state(parent.id)).state).toBe("cancelled");
    const ch = await state(child.id);
    expect(ch.state).toBe("running");
    expect(ch.cancelRequested).toBe(true);
  });

  it("only the requester, an approver or an admin may cancel", async () => {
    const t = await c.task({
      agentId: "comms",
      chatId: "case-1",
      requestedBy: { kind: "user", id: "u-maya" },
    });
    expect((await c.scheduler.requestCancel(t.id, { id: "u-other", role: "operator" })).ok).toBe(false);
    expect((await c.scheduler.requestCancel(t.id, { id: "u-ana", role: "approver" })).ok).toBe(true);
  });
});
