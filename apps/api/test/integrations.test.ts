/**
 * Servers added by URL (PLAN section 5, "Add a tool by URL"): their tools start unreviewed and
 * reach no agent; an admin reviews each one; a reviewed read runs on its own while a write still
 * asks a person; only admins can do any of this; and it all survives a restart.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWeatherServer } from "@opsdeck/example-weather-mcp";
import type { ToolCall } from "@opsdeck/shared";
import { insurance } from "@opsdeck/verticals";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { agents, approvals, auditLog, integrations, toolPolicies } from "../src/db/schema";
import { seed } from "../src/db/seed";
import { serveApp } from "../src/lib/serve";
import { createSystem, type System } from "../src/system";
import { makeTestCore, type TestCore } from "./helpers";

let t: TestCore;
let sys: System;
let weather: { url: string; close: () => Promise<void> };
let app: ReturnType<typeof createApp>;
const screensDir = join(tmpdir(), "opsdeck-integrations-screens");

const boot = () =>
  createSystem({
    db: t.db,
    clock: t.clock,
    vertical: insurance,
    screensDir,
    runner: { heartbeatMs: 60_000 },
    integrations: { timeoutMs: 2_000 },
  });

beforeAll(async () => {
  t = await makeTestCore();
  weather = await serveApp(createWeatherServer().app);
  sys = await boot();
  app = createApp(sys);
}, 30_000);
afterAll(async () => {
  await sys.close();
  await weather.close();
  await t.close();
});

const as = (user: string, method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { "content-type": "application/json", "x-opsdeck-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

let n = 0;
const call = (name: string, args: unknown): ToolCall => ({
  id: `call_int_${++n}`,
  name,
  arguments: JSON.stringify(args),
});

/** A running Intake task to propose calls from (each in its own chat, with slots to spare). */
async function running() {
  await t.setCapacity("intake", 50);
  const task = await sys.core.scheduler.createTask({
    agentId: "intake",
    chatId: `test-int-${n}`,
    title: `check ${++n}`,
    brief: "test",
    requestedBy: { kind: "user", id: "u-maya" },
  });
  const claimed = await sys.core.scheduler.claimNext(`w-${n}`);
  expect(claimed?.id).toBe(task.id);
  return { task: claimed!, worker: `w-${n}` };
}

const policy = async (tool: string) =>
  (await t.db.select().from(toolPolicies).where(eq(toolPolicies.tool, tool)))[0];
const intakeTools = async () => (await t.db.select().from(agents).where(eq(agents.id, "intake")))[0]!.tools;

describe("adding a server by URL", () => {
  it("is for admins only, checked on the server", async () => {
    for (const user of ["u-maya", "u-ana"]) {
      expect((await as(user, "POST", "/admin/integrations", { url: `${weather.url}/mcp` })).status).toBe(403);
      expect(
        (await as(user, "PUT", "/admin/tools/get_forecast", { risk: "read", mode: "auto" })).status,
      ).toBe(403);
      expect(
        (await as(user, "PUT", "/admin/branding", { product: "Acme", color: "#112233", logo: null })).status,
      ).toBe(403);
    }
    expect(await t.db.select().from(integrations).where(eq(integrations.builtin, false))).toHaveLength(0);
  });

  it("explains an unreachable URL instead of failing", async () => {
    const r = await as("u-devon", "POST", "/admin/integrations", { url: "http://127.0.0.1:9/mcp" });
    expect(r.status).toBe(422);
    expect(((await r.json()) as { error: string }).error).toMatch(/Couldn't connect/);
  });

  it("registers the server's tools as unreviewed, held by no agent", async () => {
    const r = await as("u-devon", "POST", "/admin/integrations", {
      url: `${weather.url}/mcp`,
      name: "Weather",
    });
    expect(r.status).toBe(201);
    const body = (await r.json()) as { integration: { id: string }; tools: string[] };
    expect(body.integration.id).toBe("weather");
    expect(body.tools.sort()).toEqual(["create_storm_alert", "delete_storm_alert", "get_forecast"]);

    for (const tool of body.tools) {
      const p = (await policy(tool))!;
      // Stored as a write until reviewed, so a task whose only call to it failed isn't "done".
      expect([p.server, p.reviewStatus, p.mode, p.risk]).toEqual([
        "weather",
        "unreviewed",
        "approve",
        "write",
      ]);
    }
    expect(await intakeTools()).not.toContain("get_forecast");

    // The server's hints become a proposal for the admin, never a policy by themselves.
    const tools = (await (await as("u-devon", "GET", "/tools")).json()) as {
      name: string;
      proposal: { risk: string; mode: string } | null;
    }[];
    const byName = Object.fromEntries(tools.map((x) => [x.name, x]));
    expect(byName.get_forecast!.proposal).toMatchObject({ risk: "read", mode: "auto" });
    expect(byName.create_storm_alert!.proposal).toMatchObject({ risk: "write", mode: "approve" });
    expect(byName.delete_storm_alert!.proposal).toMatchObject({ risk: "destructive", mode: "block" });
    expect(byName.search_customers!.proposal).toBeNull();

    // Adding the same URL twice is refused.
    expect((await as("u-devon", "POST", "/admin/integrations", { url: `${weather.url}/mcp` })).status).toBe(
      409,
    );
  });

  it("keeps unreviewed tools away from agents: denied, and never automatic even if assigned", async () => {
    let ctx = await running();
    expect((await sys.core.gateway.propose(ctx, call("get_forecast", { city: "Springfield" }))).status).toBe(
      "denied",
    );
    // Even if something put it on an allowlist, a tool claiming to be read-only still asks first.
    await t.db
      .update(agents)
      .set({ tools: [...(await intakeTools()), "get_forecast"] })
      .where(eq(agents.id, "intake"));
    ctx = await running();
    const r = await sys.core.gateway.propose(ctx, call("get_forecast", { city: "Springfield" }));
    expect(r.status).toBe("pending_approval");
    await t.db
      .update(agents)
      .set({ tools: (await intakeTools()).filter((x) => x !== "get_forecast") })
      .where(eq(agents.id, "intake"));
  });
});

describe("reviewing a tool", () => {
  it("rejects policies that break the rules, and built-in tools", async () => {
    const bad = await as("u-devon", "PUT", "/admin/tools/create_storm_alert", {
      risk: "write",
      mode: "auto",
      protection: null,
      agentIds: [],
    });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { error: string }).error).toMatch(/protection/);
    expect(
      (
        await as("u-devon", "PUT", "/admin/tools/delete_storm_alert", {
          risk: "destructive",
          mode: "auto",
          protection: "manual",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await as("u-devon", "PUT", "/admin/tools/send_email", {
          risk: "external",
          mode: "auto",
          protection: "reconcilable",
        })
      ).status,
    ).toBe(422);
    const reviewedWriteAuto = await as("u-devon", "PUT", "/admin/tools/create_storm_alert", {
      risk: "write",
      mode: "auto",
      protection: "idempotent",
    });
    expect(reviewedWriteAuto.status).toBe(422);
    expect(((await reviewedWriteAuto.json()) as { error: string }).error).toMatch(/only a read tool/);
    expect((await policy("create_storm_alert"))!.reviewStatus).toBe("unreviewed");
  });

  it("runs a reviewed read on its own, and audits the review", async () => {
    const r = await as("u-devon", "PUT", "/admin/tools/get_forecast", {
      risk: "read",
      mode: "auto",
      agentIds: ["intake"],
    });
    expect(r.status).toBe(200);
    expect(await intakeTools()).toContain("get_forecast");
    const ctx = await running();
    const out = await sys.core.gateway.propose(ctx, call("get_forecast", { city: "Springfield", days: 2 }));
    expect(out.status).toBe("success");
    expect(out.content).toMatch(/Day 2/);

    const reviews = await t.db.select().from(auditLog).where(eq(auditLog.action, "tool.reviewed"));
    expect(reviews.at(-1)).toMatchObject({ tool: "get_forecast" });
    expect((reviews.at(-1)!.detail as { given: string[] }).given).toEqual(["intake"]);
  });

  it("makes a reviewed write wait for a person", async () => {
    expect(
      (
        await as("u-devon", "PUT", "/admin/tools/create_storm_alert", {
          risk: "write",
          mode: "approve",
          protection: "idempotent",
          agentIds: ["intake"],
        })
      ).status,
    ).toBe(200);
    const ctx = await running();
    const r = await sys.core.gateway.propose(
      ctx,
      call("create_storm_alert", { area: "Lakeside", message: "Hail" }),
    );
    expect(r.status).toBe("pending_approval");
    const [a] = await t.db.select().from(approvals).where(eq(approvals.taskId, ctx.task.id));
    expect(a?.status).toBe("pending");
  });

  it("gives outside agents read tools only", async () => {
    await t.db.insert(agents).values({
      id: "partner",
      role: "outside",
      name: "Partner bot",
      job: "test",
      avatar: "🤝",
      color: "#333333",
      instructions: "",
      tools: [],
      handoffTargets: [],
    });
    const r = await as("u-devon", "PUT", "/admin/tools/create_storm_alert", {
      risk: "write",
      mode: "approve",
      protection: "idempotent",
      agentIds: ["partner"],
    });
    expect(r.status).toBe(422);
    expect(
      (
        await as("u-devon", "PUT", "/admin/tools/get_forecast", {
          risk: "read",
          mode: "auto",
          agentIds: ["intake", "partner"],
        })
      ).status,
    ).toBe(200);
  });
});

describe("branding", () => {
  it("is stored, validated and returned in the bootstrap", async () => {
    expect(
      (
        await as("u-devon", "PUT", "/admin/branding", {
          product: "Lakeside Agency",
          color: "red",
          logo: null,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as("u-devon", "PUT", "/admin/branding", {
          product: "Lakeside Agency",
          color: "#0f766e",
          logo: "🌊",
        })
      ).status,
    ).toBe(200);
    const b = (await (await as("u-maya", "GET", "/bootstrap")).json()) as { branding: unknown };
    expect(b.branding).toEqual({ product: "Lakeside Agency", color: "#0f766e", logo: "🌊" });
  });
});

describe("after a restart", () => {
  it("reconnects the server and keeps every review and assignment", async () => {
    await sys.close();
    await seed(t.db, insurance); // what every boot does
    sys = await boot();
    app = createApp(sys);
    expect(sys.core.tools.get("get_forecast")?.def.server).toBe("weather");
    expect(await intakeTools()).toEqual(expect.arrayContaining(["get_forecast", "create_storm_alert"]));
    expect((await policy("get_forecast"))!.reviewStatus).toBe("reviewed");
    const ctx = await running();
    expect((await sys.core.gateway.propose(ctx, call("get_forecast", { city: "Lakeside" }))).status).toBe(
      "success",
    );
    const [w] = await t.db.select().from(integrations).where(eq(integrations.id, "weather"));
    expect(w?.health).toBe("ok");
  });

  it("lists a server that's down without failing to boot, and removing it takes its tools away", async () => {
    await sys.close();
    await weather.close();
    sys = await boot();
    app = createApp(sys);
    const [w] = await t.db.select().from(integrations).where(eq(integrations.id, "weather"));
    expect(w?.health).toBe("down");
    expect(sys.core.tools.get("get_forecast")).toBeNull();

    expect((await as("u-devon", "DELETE", "/admin/integrations/crm")).status).toBe(422);
    expect((await as("u-devon", "DELETE", "/admin/integrations/weather")).status).toBe(200);
    expect(await intakeTools()).not.toContain("get_forecast");
    expect(await policy("get_forecast")).toBeUndefined();
    weather = await serveApp(createWeatherServer().app); // for afterAll
  });
});
