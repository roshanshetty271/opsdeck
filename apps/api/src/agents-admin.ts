import {
  AddAgent,
  AddOutsideAgent,
  type Agent,
  AgentPatch,
  type AguiCheck,
  outsideChatOnly,
} from "@opsdeck/shared";
import { eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { Core } from "./core";
import { agents, settings, toolPolicies, users } from "./db/schema";
import { CUSTOMIZED_KEY, directChatId } from "./db/seed";
import { runAguiCheck } from "./harness/agui-check";
import { audit } from "./harness/audit";
import type { Fetch } from "./harness/model/agui";

type Env = { Variables: { user: typeof users.$inferSelect } };
type AgentRow = typeof agents.$inferSelect;

/** Read-only tools an outside agent starts with once it passes the check. An admin grants more. */
const OUTSIDE_STARTER_TOOLS = ["search_customers", "get_customer", "search_documents", "get_document"];

const toAgent = (r: AgentRow): Agent => ({
  ...r,
  role: r.role as Agent["role"],
  agui: r.agui as Agent["agui"],
});

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(\d)/, "a-$1")
    .slice(0, 32) || "agent";

/**
 * Admin routes for the team: add an agent, add an outside agent by its AG-UI endpoint (the
 * conformance check runs first), re-run the check, and edit profiles. Every route checks the
 * signed-in user's role on the server.
 */
export function registerAgentAdmin(api: Hono<Env>, core: Core, opts: { fetch?: Fetch } = {}) {
  const admin = (c: Context<Env>) =>
    c.get("user").role === "admin" ? null : c.json({ error: "Admins only" }, 403);

  const freeId = async (name: string) => {
    const taken = new Set((await core.db.select({ id: agents.id }).from(agents)).map((a) => a.id));
    const base = slug(name);
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    return id;
  };

  const create = async (row: AgentRow, actor: string, detail: Record<string, unknown>) => {
    const staff = await core.db.select({ id: users.id }).from(users);
    return core.txr.run(async (c) => {
      await c.tx.insert(agents).values(row);
      await core.chats.create(
        {
          id: directChatId(row.id),
          kind: "direct",
          title: row.name,
          agentIds: [row.id],
          userIds: staff.map((s) => s.id),
        },
        c,
      );
      await audit(
        c.tx,
        { actor: { kind: "user", id: actor }, action: "agent.added", detail: { agentId: row.id, ...detail } },
        core.clock.now(),
      );
      c.fx.events.push({ type: "agent.upserted", agent: toAgent(row) });
      return toAgent(row);
    });
  };

  const save = async (id: string, set: Partial<AgentRow>, actor: string, action: string, detail: object) =>
    core.txr.run(async (c) => {
      const [row] = await c.tx.update(agents).set(set).where(eq(agents.id, id)).returning();
      const [cur] = await c.tx.select().from(settings).where(eq(settings.key, CUSTOMIZED_KEY));
      const edited = new Set((cur?.value as string[] | undefined) ?? []);
      if (!edited.has(id) && row!.role !== "outside") {
        edited.add(id);
        await c.tx
          .insert(settings)
          .values({ key: CUSTOMIZED_KEY, value: [...edited] })
          .onConflictDoUpdate({ target: settings.key, set: { value: [...edited] } });
      }
      await audit(
        c.tx,
        { actor: { kind: "user", id: actor }, action, detail: { agentId: id, ...detail } },
        core.clock.now(),
      );
      c.fx.events.push({ type: "agent.upserted", agent: toAgent(row!) });
      return toAgent(row!);
    });

  const starterTools = async () => {
    const reads = new Set(
      (await core.db.select().from(toolPolicies))
        .filter((p) => p.risk === "read" && p.reviewStatus === "reviewed")
        .map((p) => p.tool),
    );
    return OUTSIDE_STARTER_TOOLS.filter((t) => reads.has(t) && core.tools.get(t));
  };

  const check = (endpoint: string): Promise<AguiCheck> =>
    runAguiCheck(endpoint, { fetch: opts.fetch, now: () => core.clock.now() });

  api.get("/agents", async (c) => c.json((await core.db.select().from(agents)).map(toAgent)));

  api.post("/admin/agents/outside", async (c) => {
    const denied = admin(c);
    if (denied) return denied;
    const body = AddOutsideAgent.parse(await c.req.json());
    const result = await check(body.endpoint);
    const agent = await create(
      {
        id: await freeId(body.name),
        role: "outside",
        name: body.name,
        job: body.job,
        avatar: body.avatar,
        color: body.color,
        instructions: "",
        // Passed: read-only tools to start. Failed: chat only.
        tools: result.passed ? await starterTools() : [],
        handoffTargets: [],
        capacity: 1,
        model: null,
        pinned: false,
        agui: { endpoint: body.endpoint, check: result },
      },
      c.get("user").id,
      { endpoint: body.endpoint, checkPassed: result.passed, continuation: result.continuation },
    );
    return c.json({ agent, check: result }, 201);
  });

  api.post("/admin/agents/:id/check", async (c) => {
    const denied = admin(c);
    if (denied) return denied;
    const [row] = await core.db
      .select()
      .from(agents)
      .where(eq(agents.id, c.req.param("id")));
    const agui = row?.agui as Agent["agui"];
    if (!row || !agui) return c.json({ error: "Not an outside agent" }, 404);
    const result = await check(agui.endpoint);
    // Passing for the first time grants the starter tools; failing leaves the allowlist, but the
    // gateway treats an agent that hasn't passed as chat only.
    const firstPass = result.passed && !agui.check?.passed && row.tools.length === 0;
    const agent = await save(
      row.id,
      { agui: { ...agui, check: result }, ...(firstPass ? { tools: await starterTools() } : {}) },
      c.get("user").id,
      "agent.checked",
      { endpoint: agui.endpoint, checkPassed: result.passed },
    );
    return c.json({ agent, check: result });
  });

  api.post("/admin/agents", async (c) => {
    const denied = admin(c);
    if (denied) return denied;
    const body = AddAgent.parse(await c.req.json());
    // A new agent takes the built-in agent's tools and targets for its role; the admin edits them after.
    const [template] = await core.db.select().from(agents).where(eq(agents.role, body.role));
    const agent = await create(
      {
        id: await freeId(body.name),
        role: body.role,
        name: body.name,
        job: body.job,
        avatar: body.avatar,
        color: body.color,
        instructions: body.instructions,
        tools: template?.tools ?? [],
        handoffTargets: template?.handoffTargets ?? [],
        capacity: 1,
        model: null,
        pinned: false,
        agui: null,
      },
      c.get("user").id,
      { role: body.role },
    );
    return c.json({ agent }, 201);
  });

  api.patch("/admin/agents/:id", async (c) => {
    const denied = admin(c);
    if (denied) return denied;
    const id = c.req.param("id");
    const patch = AgentPatch.parse(await c.req.json());
    const [row] = await core.db.select().from(agents).where(eq(agents.id, id));
    if (!row) return c.json({ error: "No such agent" }, 404);
    if (patch.tools) {
      const unknown = patch.tools.filter((t) => t === "handoff" || !core.tools.get(t));
      if (unknown.length) return c.json({ error: `Unknown tool: ${unknown.join(", ")}` }, 422);
      if (patch.tools.length && outsideChatOnly(toAgent(row)))
        return c.json({ error: `${row.name} gets tools once it passes the AG-UI check` }, 422);
    }
    if (patch.handoffTargets) {
      const ids = new Set((await core.db.select({ id: agents.id }).from(agents)).map((a) => a.id));
      const bad = patch.handoffTargets.filter((t) => t === id || !ids.has(t));
      if (bad.length) return c.json({ error: `Can't hand off to: ${bad.join(", ")}` }, 422);
      if (patch.handoffTargets.length && outsideChatOnly(toAgent(row)))
        return c.json({ error: `${row.name} gets handoffs once it passes the AG-UI check` }, 422);
    }
    const changed = Object.keys(patch).filter(
      (k) => JSON.stringify(patch[k as keyof AgentPatch]) !== JSON.stringify(row[k as keyof AgentRow]),
    );
    if (!changed.length) return c.json({ agent: toAgent(row) });
    const agent = await save(id, patch, c.get("user").id, "agent.updated", {
      changed,
      ...(patch.tools ? { tools: patch.tools } : {}),
    });
    return c.json({ agent });
  });
}
