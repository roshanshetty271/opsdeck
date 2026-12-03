/**
 * Outside agents over AG-UI (decision 21): the conformance check passes the reference agent and
 * fails broken ones, and a passing agent's calls to OpsDeck's tools go through the gateway, so a
 * send waits for a person's approval like any other agent's.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOutsideAgent } from "@opsdeck/example-outside-agent";
import { insurance } from "@opsdeck/verticals";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { agents, approvals, auditLog, tasks } from "../src/db/schema";
import { runAguiCheck } from "../src/harness/agui-check";
import { toAguiMessages } from "../src/harness/model/agui";
import { serveApp } from "../src/lib/serve";
import { createSystem, type System } from "../src/system";
import { makeTestCore, type TestCore } from "./helpers";

type FetchApp = { fetch: (r: Request) => Response | Promise<Response> };
const via = (app: FetchApp) => (url: string, init: RequestInit) =>
  Promise.resolve(app.fetch(new Request(url, init)));

const sse = (events: object[]) =>
  new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });

/** Answers in JSON instead of an event stream. */
const jsonAgent = new Hono().post("/agent", (c) => c.json({ reply: "hello" }));

/** Streams valid events but ignores the tools it's given. */
const chattyAgent = new Hono().post("/agent", async (c) => {
  const { threadId, runId } = await c.req.json();
  return sse([
    { type: "RUN_STARTED", threadId, runId },
    { type: "TEXT_MESSAGE_START", messageId: "m", role: "assistant" },
    { type: "TEXT_MESSAGE_CONTENT", messageId: "m", delta: "I don't use tools." },
    { type: "TEXT_MESSAGE_END", messageId: "m" },
    { type: "RUN_FINISHED", threadId, runId },
  ]);
});

/** Calls the first tool every run, whatever the last result said: it retries rejected calls. */
const stubbornAgent = new Hono().post("/agent", async (c) => {
  const { threadId, runId, tools, messages } = await c.req.json();
  const code = String(messages[1]?.content ?? "").match(/"code":"([^"]+)"/)?.[1];
  const id = `call_${crypto.randomUUID().slice(0, 6)}`;
  return sse([
    { type: "RUN_STARTED", threadId, runId },
    { type: "TOOL_CALL_START", toolCallId: id, toolCallName: tools[0].name },
    { type: "TOOL_CALL_ARGS", toolCallId: id, delta: JSON.stringify({ code }) },
    { type: "TOOL_CALL_END", toolCallId: id },
    { type: "RUN_FINISHED", threadId, runId },
  ]);
});

const required = (check: Awaited<ReturnType<typeof runAguiCheck>>, name: string) =>
  check.items.find((i) => i.name === name);

describe("AG-UI conformance check", () => {
  it("passes the reference outside agent", async () => {
    const check = await runAguiCheck("http://agent.test/agent", { fetch: via(createOutsideAgent()) });
    const failed = check.items.filter((i) => !i.passed).map((i) => `${i.name}: ${i.detail}`);
    expect(failed).toEqual([]);
    expect(check.passed).toBe(true);
    expect(check.continuation).toBe("thread_state");
  });

  it("fails an agent that doesn't stream AG-UI events", async () => {
    const check = await runAguiCheck("http://agent.test/agent", { fetch: via(jsonAgent) });
    expect(check.passed).toBe(false);
    expect(required(check, "Speaks AG-UI over SSE")?.passed).toBe(false);
    expect(required(check, "Describes its capabilities")).toMatchObject({ required: false, passed: false });
  });

  it("fails an agent that ignores the tools OpsDeck passes", async () => {
    const check = await runAguiCheck("http://agent.test/agent", { fetch: via(chattyAgent) });
    expect(check.passed).toBe(false);
    expect(required(check, "Speaks AG-UI over SSE")?.passed).toBe(true);
    expect(required(check, "Uses tools OpsDeck passes at run time")?.passed).toBe(false);
  });

  it("fails an agent that retries a rejected call", async () => {
    const check = await runAguiCheck("http://agent.test/agent", { fetch: via(stubbornAgent) });
    expect(check.passed).toBe(false);
    expect(required(check, "Uses tools OpsDeck passes at run time")?.passed).toBe(true);
    expect(required(check, "Stops after a rejection")?.passed).toBe(false);
    expect(required(check, "Stops when a policy blocks a call")?.passed).toBe(false);
  });

  it("marks results that didn't succeed as errors", () => {
    const msgs = toAguiMessages("sys", [
      { role: "user", content: "go" },
      { role: "assistant", content: null, toolCalls: [{ id: "c1", name: "send_email", arguments: "{}" }] },
      { role: "tool", toolCallId: "c1", content: "rejected: A person rejected this", status: "rejected" },
    ]);
    expect(msgs.map((m) => m.id)).toEqual(["m0-system", "m1-user", "m2-assistant", "m3-tool"]);
    expect(msgs[3]).toMatchObject({
      role: "tool",
      toolCallId: "c1",
      error: "rejected: A person rejected this",
    });
  });
});

describe("an outside agent on the team", () => {
  let t: TestCore;
  let sys: System;
  let app: ReturnType<typeof createApp>;
  let ref: { url: string; close: () => Promise<void> };
  let broken: { url: string; close: () => Promise<void> };

  beforeAll(async () => {
    t = await makeTestCore();
    sys = await createSystem({
      db: t.db,
      clock: t.clock,
      vertical: insurance,
      screensDir: join(tmpdir(), "opsdeck-agui-screens"),
      runner: { heartbeatMs: 60_000 },
    });
    app = createApp(sys);
    ref = await serveApp(createOutsideAgent());
    broken = await serveApp(chattyAgent);
  }, 30_000);
  afterAll(async () => {
    await ref.close();
    await broken.close();
    await sys.close();
    await t.close();
  });

  const call = (path: string, user: string, method = "GET", body?: unknown) =>
    app.request(`/api${path}`, {
      method,
      headers: { "content-type": "application/json", "x-opsdeck-user": user },
      body: body ? JSON.stringify(body) : undefined,
    });

  it("only admins can add one", async () => {
    const res = await call("/admin/agents/outside", "u-maya", "POST", {
      name: "Scout",
      endpoint: `${ref.url}/agent`,
    });
    expect(res.status).toBe(403);
  });

  it("joins with read-only tools after passing the check, and its send waits for approval", async () => {
    const res = await call("/admin/agents/outside", "u-devon", "POST", {
      name: "Scout",
      endpoint: `${ref.url}/agent`,
    });
    expect(res.status).toBe(201);
    const { agent, check } = (await res.json()) as {
      agent: { id: string; tools: string[]; role: string };
      check: { passed: boolean };
    };
    expect(check.passed).toBe(true);
    expect(agent).toMatchObject({ id: "scout", role: "outside" });
    expect(agent.tools).toContain("search_customers");
    expect(agent.tools).not.toContain("send_email");

    // With read-only tools it can look someone up but not send anything.
    const ask = { text: "Look up Jordan Smith and send them a check-in", mentions: [] };
    expect((await call("/chats/dm-scout/messages", "u-maya", "POST", ask)).status).toBe(201);
    await sys.runner.drain();
    const [first] = await t.db.select().from(tasks).where(eq(tasks.agentId, "scout"));
    expect(first).toMatchObject({ state: "done" });
    expect(first!.outcome).toContain("can't email them");

    // An admin grants send_email; now the email waits for a person, like any agent's.
    const grant = await call("/admin/agents/scout", "u-devon", "PATCH", {
      tools: [...agent.tools, "send_email"],
    });
    expect(grant.status).toBe(200);
    expect((await call("/chats/dm-scout/messages", "u-maya", "POST", ask)).status).toBe(201);
    await sys.runner.drain();
    const waiting = await t.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.agentId, "scout"), eq(tasks.state, "waiting")));
    expect(waiting).toHaveLength(1);
    const [approval] = await t.db.select().from(approvals).where(eq(approvals.taskId, waiting[0]!.id));
    expect(approval).toMatchObject({ tool: "send_email", status: "pending" });
    const revs = await sys.core.approvals.revisions(approval!.id);
    expect((revs.at(-1)!.payload as { to: string }).to).toBe("jordan.smith@example.com");

    // A person approves; the agent continues from the result in a new run and finishes.
    const decided = await call(`/approvals/${approval!.id}/decision`, "u-ana", "POST", {
      action: "approve",
      revision: revs.at(-1)!.revision,
      hash: revs.at(-1)!.hash,
    });
    expect(decided.status).toBe(200);
    await sys.runner.drain();
    const done = (await t.db.select().from(tasks).where(eq(tasks.id, waiting[0]!.id)))[0]!;
    expect(done.state).toBe("done");
    expect(done.outcome).toContain("Sent the check-in to Jordan Smith");
    const sent = (sys.stores.mailTransport as unknown as { sent: { to: string }[] }).sent;
    expect(sent.some((m) => m.to === "jordan.smith@example.com")).toBe(true);
  });

  it("gets chat only when it fails the check", async () => {
    const res = await call("/admin/agents/outside", "u-devon", "POST", {
      name: "Chatty",
      endpoint: `${broken.url}/agent`,
    });
    const { agent, check } = (await res.json()) as {
      agent: { id: string; tools: string[] };
      check: { passed: boolean };
    };
    expect(check.passed).toBe(false);
    expect(agent.tools).toEqual([]);
    const grant = await call(`/admin/agents/${agent.id}`, "u-devon", "PATCH", {
      tools: ["search_customers"],
    });
    expect(grant.status).toBe(422);
    const actions = (await t.db.select().from(auditLog)).map((r) => r.action);
    expect(actions).toContain("agent.added");
    expect(actions).toContain("agent.updated");
  });

  it("keeps an admin's edits to a built-in agent across a re-seed", async () => {
    const res = await call("/admin/agents/comms", "u-devon", "PATCH", { job: "Writes to customers, warmly" });
    expect(res.status).toBe(200);
    const { seed } = await import("../src/db/seed");
    await seed(t.db, insurance);
    const [comms] = await t.db.select().from(agents).where(eq(agents.id, "comms"));
    expect(comms!.job).toBe("Writes to customers, warmly");
    expect((await call("/admin/agents/comms", "u-ana", "PATCH", { job: "x" })).status).toBe(403);
  });
});
