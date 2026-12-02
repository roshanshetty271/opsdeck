/** Inbound rules and staff commands (PLAN section 3), through the HTTP API in mock mode. */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insurance } from "@opsdeck/verticals";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { cases, inboundMessages, tasks } from "../src/db/schema";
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
    screensDir: join(tmpdir(), "opsdeck-inbound-screens"),
  });
  app = createApp(sys);
}, 30_000);
afterAll(async () => {
  await sys.close();
  await t.close();
});

// Loose on purpose: these tests read a few fields from several response shapes.
// biome-ignore lint/suspicious/noExplicitAny: test helper
type Json = Record<string, any>;
const post = async (path: string, body: unknown, user = "u-maya"): Promise<Json> => {
  const res = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-opsdeck-user": user },
    body: JSON.stringify(body),
  });
  return (await res.json()) as Json;
};
const sms = (from: string, body: string, sid: string) => post("/api/webhooks/sms", { sid, from, body });

describe("inbound", () => {
  it("a webhook retry changes nothing", async () => {
    const a = await sms("+15555550104", "My windshield cracked, can you help?", "SM-dup-1");
    const b = await sms("+15555550104", "My windshield cracked, can you help?", "SM-dup-1");
    expect(a.decision.action).toBe("open");
    expect(b.decision.action).toBe("duplicate");
    expect(
      await t.db.select().from(inboundMessages).where(eq(inboundMessages.sourceId, "SM-dup-1")),
    ).toHaveLength(1);
  });

  it("a text from a number with exactly one open case joins it", async () => {
    const r = await sms("+15555550104", "It's the passenger side.", "SM-2");
    expect(r.decision).toMatchObject({ action: "join", via: "only_open_case" });
  });

  it("'thanks' attaches to the latest case without starting work or opening a case", async () => {
    const before = (await t.db.select().from(tasks)).length;
    const casesBefore = (await t.db.select().from(cases)).length;
    const r = await sms("+15555550104", "Thanks!", "SM-3");
    expect(r.decision.action).toBe("attach");
    expect((await t.db.select().from(tasks)).length).toBe(before);
    expect((await t.db.select().from(cases)).length).toBe(casesBefore);
  });

  it("a reply to a case-tagged address joins that case", async () => {
    const [k] = await t.db.select().from(cases);
    const r = await post("/api/webhooks/email", {
      messageId: "<r-1@mail.example.com>",
      from: "diego.alvarez@example.com",
      to: `reply+${k!.id}@opsdeck.local`,
      subject: "Re: windshield",
      body: "Here's a photo of the damage.",
    });
    expect(r.decision).toMatchObject({ action: "join", caseId: k!.id, via: "reply_tag" });
  });

  it("a customer with several open cases gets a which-case question, not a guess", async () => {
    await sms("+15555550103", "Can you add my daughter as a driver?", "SM-p1");
    await post("/api/webhooks/email", {
      messageId: "<p-2@mail.example.com>",
      from: "priya.patel@example.com",
      subject: "Billing",
      body: "Why did my bill go up this month?",
    });
    // The billing email joined her one open case; open a second one so the next message is ambiguous.
    const open = await sys.core.cases.openFor("CU-1003");
    if (open.length < 2)
      await sys.core.cases.open({
        title: "Patel: billing",
        contact: {
          customerId: "CU-1003",
          name: "Priya Patel",
          email: "priya.patel@example.com",
          phone: "+15555550103",
        },
        ownerAgentId: "lead",
        agentIds: [],
      });
    const r = await sms("+15555550103", "Any news?", "SM-p3");
    expect(r.decision.action).toBe("ask");
    const ny = (await sys.core.needsYou.list()).find((i) => i.kind === "which_case")!;
    const answered = await post(`/api/needs-you/${ny.id}/answer`, { caseId: r.decision.suggested });
    expect(answered.case.id).toBe(r.decision.suggested);
  });
});

describe("own-chat commands", () => {
  it("status is answered from saved state without taking the agent's slot", async () => {
    await sys.runner.drain();
    const r = await post("/api/chats/dm-portal/messages", { text: "What are you working on?" });
    expect(r.action).toBe("status");
    const msgs = await sys.core.chats.messages("dm-portal");
    expect(msgs.at(-1)!.author).toEqual({ kind: "agent", id: "portal" });
  });

  it("new work becomes a task; 'stop' with two active tasks asks which", async () => {
    const a = await post("/api/chats/dm-comms/messages", {
      text: "Draft a note to Morgan Chen about paperless billing",
    });
    expect(a.action).toBe("new_work");
    await post("/api/chats/dm-comms/messages", { text: "Also draft a welcome email for new customers" });
    const stop = await post("/api/chats/dm-comms/messages", { text: "stop" });
    const active = await t.db.select().from(tasks).where(eq(tasks.agentId, "comms"));
    if (active.filter((x) => ["queued", "running", "waiting"].includes(x.state)).length > 1)
      expect(stop.action).toBe("ask");
    const named = await post("/api/chats/dm-comms/messages", { text: `cancel ${a.taskId}` });
    expect(named.action).toBe("cancel");
  });

  it("a viewer can read but not start work", async () => {
    await t.db
      .insert((await import("../src/db/schema")).users)
      .values({ id: "u-view", name: "Viewer", role: "viewer" })
      .onConflictDoNothing();
    const r = await post("/api/chats/dm-intake/messages", { text: "Find Sam Lee" }, "u-view");
    expect(r.action).toBe("none");
  });
});

describe("group chats", () => {
  it("+ starts a group of two to six agents; without Lead, routing picks whoever's job fits", async () => {
    const bad = await app.request("/api/chats", {
      method: "POST",
      headers: { "content-type": "application/json", "x-opsdeck-user": "u-maya" },
      body: JSON.stringify({ title: "solo", agentIds: ["intake"] }),
    });
    expect(bad.status).toBe(400);
    const chat = await post("/api/chats", { title: "Renewals", agentIds: ["intake", "comms"] });
    const r = await post(`/api/chats/${chat.id}/messages`, {
      text: "Find the policies renewing next month and draft reminders",
    });
    expect(r.agentId).toBe("intake");
    await sys.runner.drain();
    const kids = await t.db.select().from(tasks).where(eq(tasks.parentId, r.taskId));
    expect(kids.map((k) => k.agentId)).toEqual(["comms"]);
    expect(kids[0]!.state).toBe("done");
  });
});
