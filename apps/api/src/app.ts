import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, normalize } from "node:path";
import {
  ApprovalDecision,
  CONTRACT_VERSION,
  InboundMessage,
  NewGroupChat,
  PostMessage,
} from "@opsdeck/shared";
import { verticals } from "@opsdeck/verticals";
import { and, desc, eq, inArray, max, ne } from "drizzle-orm";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { registerAgentAdmin } from "./agents-admin";
import { Calls } from "./channels/calls";
import { Ingest } from "./channels/ingest";
import {
  agents,
  approvals,
  auditLog,
  chats as chatsTable,
  integrations,
  messages as messageRows,
  runEvents,
  runs,
  settings,
  tasks,
  toolPolicies,
  users,
} from "./db/schema";
import { audit, verifyAuditChain } from "./harness/audit";
import { Commands } from "./harness/commands";
import { Router } from "./harness/router";
import { iso } from "./lib/clock";
import { toApproval, toMessage, toTask } from "./lib/mappers";
import type { System } from "./system";
import { AddServer, BUILTIN_SERVERS, proposePolicy, ToolReview } from "./tools/integrations";

export const Branding = z.object({
  product: z.string().trim().min(1).max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex color like #1a1917"),
  logo: z.string().trim().max(8).nullable(),
});
export type Branding = z.infer<typeof Branding>;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

/** Serve one file; works on Bun and Node alike. */
function fileResponse(path: string): Response | null {
  if (!existsSync(path)) return null;
  const type = TYPES[extname(path)] ?? "application/octet-stream";
  const cache = path.endsWith("index.html") ? "no-cache" : "public, max-age=3600";
  return new Response(readFileSync(path), { headers: { "content-type": type, "cache-control": cache } });
}

export interface AppOptions {
  webDist?: string;
  /** Close this vertical and start another in the same process (set by the server, not tests). */
  switchVertical?: (id: string) => Promise<void>;
}

export function createApp(sys?: System, opts: AppOptions = {}) {
  const app = new Hono();
  // A bad request is the caller's mistake (400), not a server failure (500).
  app.onError((err, c) => {
    if (err instanceof SyntaxError) return c.json({ error: "The request body isn't valid JSON" }, 400);
    if (err instanceof z.ZodError)
      return c.json({ error: err.issues[0]?.message ?? "Invalid request", issues: err.issues }, 400);
    console.error(err);
    return c.json({ error: "Internal error" }, 500);
  });
  app.get("/health", (c) => c.json({ ok: true, contract: CONTRACT_VERSION }));
  if (!sys) return app;

  const { core } = sys;
  const router = new Router(sys.model, sys.modelName, async (purpose, u, model) => {
    await core.db.insert(runs).values({
      purpose,
      model,
      steps: 1,
      inputTokens: u.inputTokens,
      cachedInputTokens: u.cachedInputTokens,
      outputTokens: u.outputTokens,
      costUsd: u.costUsd,
      status: "stop",
      createdAt: iso(core.clock.now()),
    });
  });
  const ingest = new Ingest(core, router);
  const commands = new Commands(core, router);
  const calls = new Calls(core, ingest);
  void calls.recover().catch((e) => console.error("call recovery failed", e));
  const api = new Hono<{ Variables: { user: typeof users.$inferSelect } }>();

  // A role switcher stands in for login in v0.1: the UI sends the chosen user's ID.
  api.use("*", async (c, next) => {
    const id = c.req.header("x-opsdeck-user") ?? "u-maya";
    const [u] = await core.db.select().from(users).where(eq(users.id, id));
    if (!u) return c.json({ error: "unknown user" }, 401);
    c.set("user", u);
    await next();
  });

  const readBranding = async (): Promise<Branding> => {
    const [row] = await core.db.select().from(settings).where(eq(settings.key, "branding"));
    const v = (row?.value ?? {}) as Partial<Branding>;
    return {
      product: v.product || core.vertical.labels.product,
      color: v.color || "#1a1917",
      logo: v.logo ?? null,
    };
  };

  // Admin pages: the role is checked here, on the server, whatever the UI shows.
  api.use("/admin/*", async (c, next) => {
    if (c.get("user").role !== "admin") return c.json({ error: "Only an admin can do that" }, 403);
    await next();
  });

  api.get("/bootstrap", async (c) => {
    const [agentRows, userRows, chats, cases, taskRows, approvalRows, needsYou, receipts, branding] =
      await Promise.all([
        core.db.select().from(agents),
        core.db.select().from(users),
        core.chats.list(),
        core.cases.list(),
        core.db.select().from(tasks).orderBy(desc(tasks.num)).limit(200),
        core.db.select().from(approvals).orderBy(desc(approvals.createdAt)).limit(100),
        core.needsYou.list(),
        core.receipts.all(),
        readBranding(),
      ]);
    const revisions = Object.fromEntries(
      await Promise.all(approvalRows.map(async (a) => [a.id, await core.approvals.revisions(a.id)] as const)),
    );
    await core.bus.flush();
    const [{ last }] = (await core.db.select({ last: max(runEvents.seq) }).from(runEvents)) as [
      { last: number | null },
    ];
    // The newest visible message in each chat, for sidebar previews.
    const recent = await core.db
      .select()
      .from(messageRows)
      .where(eq(messageRows.folded, false))
      .orderBy(desc(messageRows.seq))
      .limit(3000);
    const lastMessages: Record<string, ReturnType<typeof toMessage>> = {};
    for (const m of recent) if (!lastMessages[m.chatId]) lastMessages[m.chatId] = toMessage(m);
    return c.json({
      lastMessages,
      vertical: {
        id: core.vertical.id,
        name: core.vertical.name,
        labels: core.vertical.labels,
        examplePrompts: core.vertical.examplePrompts,
        demo: core.vertical.inbox[0]
          ? { from: core.vertical.inbox[0].fromName, subject: core.vertical.inbox[0].subject }
          : null,
      },
      model: { name: sys.modelName, mock: sys.model.mock },
      branding,
      agents: agentRows,
      users: userRows,
      chats,
      cases,
      tasks: taskRows.map(toTask),
      approvals: approvalRows.map(toApproval),
      revisions,
      needsYou,
      receipts,
      lastSeq: Number(last ?? 0),
      portalUrl: sys.portal.url,
    });
  });

  // Live events. A reconnecting client passes the last seq it saw and gets everything after it.
  api.get("/events", (c) =>
    streamSSE(c, async (stream) => {
      let last = Number(c.req.query("after") ?? c.req.header("last-event-id") ?? 0);
      const queue: unknown[] = [];
      let wake: (() => void) | null = null;
      const off = core.bus.subscribe((e) => {
        queue.push(e);
        wake?.();
      });
      stream.onAbort(() => {
        off();
      });
      // Send a byte at once: proxies (Vite's included) hold the headers until the body starts,
      // and the browser reports the stream open only when they arrive.
      await stream.write(": connected\nretry: 3000\n\n");
      for (const e of await core.bus.since(last)) {
        await stream.writeSSE({ id: String(e.seq), data: JSON.stringify(e) });
        last = e.seq;
      }
      while (!stream.aborted) {
        if (!queue.length) {
          await Promise.race([new Promise<void>((r) => (wake = r)), stream.sleep(15_000)]);
          wake = null;
          if (!queue.length) {
            await stream.writeSSE({ event: "ping", data: "{}" });
            continue;
          }
        }
        const e = queue.shift() as { seq: number; type: string };
        if (e.seq <= last) continue;
        last = e.seq;
        await stream.writeSSE({ id: String(e.seq), data: JSON.stringify(e) });
      }
      off();
    }),
  );

  registerAgentAdmin(api, core);

  api.get("/chats/:id/messages", async (c) => c.json(await core.chats.messages(c.req.param("id"))));

  api.post("/chats", async (c) => {
    const body = NewGroupChat.safeParse(await c.req.json());
    if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
    const staff = await core.db.select({ id: users.id }).from(users);
    const chat = await core.chats.create({
      id: `g-${crypto.randomUUID().slice(0, 8)}`,
      kind: "group",
      title: body.data.title,
      agentIds: body.data.agentIds,
      userIds: body.data.userIds.length ? body.data.userIds : staff.map((s) => s.id),
    });
    return c.json(chat, 201);
  });

  api.patch("/chats/:id", async (c) => {
    const body = z
      .object({ title: z.string().min(1).max(80).optional(), addAgents: z.array(z.string()).optional() })
      .parse(await c.req.json());
    const id = c.req.param("id");
    if (body.title) await core.db.update(chatsTable).set({ title: body.title }).where(eq(chatsTable.id, id));
    for (const a of body.addAgents ?? []) await core.chats.ensureAgent(id, a);
    const chat = await core.chats.get(id);
    if (chat) await core.bus.publish([{ type: "chat.upserted", chat }]);
    return c.json(chat);
  });

  api.post("/chats/:id/messages", async (c) => {
    const body = PostMessage.safeParse(await c.req.json());
    if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
    const u = c.get("user");
    try {
      return c.json(await commands.post(c.req.param("id"), { id: u.id, role: u.role }, body.data), 201);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });

  api.get("/tasks/:id", async (c) => {
    const t = await core.scheduler.get(c.req.param("id"));
    return t ? c.json(t) : c.json({ error: "not found" }, 404);
  });

  api.post("/tasks/:id/cancel", async (c) => {
    const u = c.get("user");
    const r = await core.scheduler.requestCancel(c.req.param("id"), { id: u.id, role: u.role });
    return c.json(r, r.ok ? 200 : 403);
  });

  api.get("/approvals/:id", async (c) => {
    const a = await core.approvals.get(c.req.param("id"));
    if (!a) return c.json({ error: "not found" }, 404);
    return c.json({ approval: a, revisions: await core.approvals.revisions(a.id) });
  });

  api.post("/approvals/:id/decision", async (c) => {
    const body = ApprovalDecision.safeParse(await c.req.json());
    if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
    const r = await core.approvals.decide(c.req.param("id"), c.get("user").id, body.data);
    const status = r.ok
      ? 200
      : r.code === "forbidden"
        ? 403
        : r.code === "not_found"
          ? 404
          : r.code === "stale_revision"
            ? 409
            : 422;
    return c.json(r, status);
  });

  api.post("/needs-you/:id/answer", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({ caseId: z.string().optional(), wentThrough: z.boolean().optional() })
      .parse(await c.req.json());
    const u = c.get("user");
    if (body.wentThrough !== undefined)
      return c.json({ ok: await core.journal.answerManual(id, u.id, body.wentThrough) });
    if (body.caseId)
      return c.json({ ok: true, case: await ingest.resolveWhichCase(id, u.id, body.caseId as string) });
    return c.json({ error: "nothing to answer" }, 400);
  });

  api.get("/receipts/:id", async (c) => {
    const r = await core.receipts.get(c.req.param("id"));
    return r ? c.json(r) : c.json({ error: "not found" }, 404);
  });

  api.get("/audit", async (c) => {
    const rows = await core.db
      .select()
      .from(auditLog)
      .orderBy(desc(auditLog.id))
      .limit(Number(c.req.query("limit") ?? 300));
    return c.json({ entries: rows, brokenAt: await verifyAuditChain(core.db) });
  });

  api.get("/tools", async (c) => {
    const policies = await core.db.select().from(toolPolicies);
    const byTool = new Map(policies.map((p) => [p.tool, p]));
    const team = await core.db.select().from(agents);
    return c.json(
      core.tools
        .all()
        .filter((t) => !t.def.name.startsWith("reconcile_") && t.def.name !== "lookup_contact")
        .map((t) => {
          const builtin = t.def.server === "internal" || t.def.server in BUILTIN_SERVERS;
          return {
            ...t.def,
            builtin,
            policy: byTool.get(t.def.name) ?? null,
            proposal: builtin ? null : proposePolicy(t.def),
            agentIds: team.filter((a) => a.tools.includes(t.def.name)).map((a) => a.id),
          };
        }),
    );
  });

  api.get("/integrations", async (c) => c.json(await core.db.select().from(integrations)));

  // The vertical dropdown. Each vertical has its own data; switching restarts the system on it.
  api.get("/verticals", (c) =>
    c.json({
      current: core.vertical.id,
      canSwitch: !!opts.switchVertical,
      verticals: Object.values(verticals).map((v) => ({ id: v.id, name: v.name })),
    }),
  );
  api.post("/admin/vertical", async (c) => {
    if (c.get("user").role !== "admin")
      return c.json({ error: "Only an admin can switch the vertical" }, 403);
    const { id } = z.object({ id: z.string() }).parse(await c.req.json());
    if (!verticals[id]) return c.json({ error: `Unknown vertical: ${id}` }, 400);
    if (id === core.vertical.id) return c.json({ ok: true, id });
    if (!opts.switchVertical) return c.json({ error: "This server can't switch verticals" }, 501);
    console.log(`${c.get("user").name} switched the vertical to ${id}`);
    await opts.switchVertical(id);
    return c.json({ ok: true, id });
  });

  api.post("/admin/integrations", async (c) => {
    const body = AddServer.safeParse(await c.req.json());
    if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
    const r = await sys.integrations.add(body.data, c.get("user").id);
    return c.json(r, r.ok ? 201 : r.code === "exists" ? 409 : 422);
  });

  api.delete("/admin/integrations/:id", async (c) => {
    const r = await sys.integrations.remove(c.req.param("id"), c.get("user").id);
    return c.json(r, r.ok ? 200 : r.code === "not_found" ? 404 : 422);
  });

  api.put("/admin/tools/:name", async (c) => {
    const body = ToolReview.safeParse(await c.req.json());
    if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
    const r = await sys.integrations.review(c.req.param("name"), body.data, c.get("user").id);
    return c.json(r, r.ok ? 200 : r.code === "not_found" ? 404 : 422);
  });

  api.get("/branding", async (c) => c.json(await readBranding()));
  api.put("/admin/branding", async (c) => {
    const body = Branding.safeParse(await c.req.json());
    if (!body.success) return c.json({ error: body.error.issues[0]?.message }, 400);
    await core.db
      .insert(settings)
      .values({ key: "branding", value: body.data })
      .onConflictDoUpdate({ target: settings.key, set: { value: body.data } });
    await core.txr.run((tx) =>
      audit(
        tx.tx,
        { actor: { kind: "user", id: c.get("user").id }, action: "branding.updated", detail: body.data },
        core.clock.now(),
      ),
    );
    return c.json(body.data);
  });

  // Inbound channels. In production these are the providers' webhooks.
  const receiveEmail = async (m: {
    messageId: string;
    from: string;
    to?: string | null;
    subject?: string | null;
    body: string;
    inReplyTo?: string | null;
    references?: string[];
  }) => {
    sys.stores.mail.receive({
      messageId: m.messageId,
      from: m.from,
      to: m.to ?? "agency@opsdeck.local",
      subject: m.subject ?? "",
      body: m.body,
      inReplyTo: m.inReplyTo ?? null,
      references: m.references ?? [],
      at: iso(core.clock.now()),
    });
    return ingest.receive(
      InboundMessage.parse({
        channel: "email",
        sourceId: m.messageId,
        from: m.from,
        to: m.to ?? null,
        subject: m.subject ?? null,
        body: m.body,
        inReplyTo: m.inReplyTo ?? null,
        references: m.references ?? [],
        receivedAt: iso(core.clock.now()),
      }),
    );
  };
  const receiveText = async (m: { sid: string; from: string; body: string }) => {
    sys.stores.sms.receive(m.from, m.body, m.sid);
    return ingest.receive(
      InboundMessage.parse({
        channel: "text",
        sourceId: m.sid,
        from: m.from,
        to: null,
        subject: null,
        body: m.body,
        inReplyTo: null,
        references: [],
        receivedAt: iso(core.clock.now()),
      }),
    );
  };

  app.post("/api/webhooks/email", async (c) => c.json(await receiveEmail(await c.req.json())));
  app.post("/api/webhooks/sms", async (c) => {
    const ct = c.req.header("content-type") ?? "";
    if (ct.includes("form")) {
      const f = await c.req.parseBody();
      return c.json(
        await receiveText({ sid: String(f.MessageSid), from: String(f.From), body: String(f.Body) }),
      );
    }
    return c.json(await receiveText(await c.req.json()));
  });

  // Demo controls: the presenter plays the customers from the customer's phone.
  api.post("/demo/start", async (c) => {
    const m = core.vertical.inbox[0]!;
    return c.json(
      await receiveEmail({
        messageId: `${m.messageId.replace(">", "")}-${Date.now()}>`,
        from: m.from,
        subject: m.subject,
        body: m.body,
      }),
    );
  });
  api.post("/demo/customer/text", async (c) => {
    const b = z.object({ from: z.string(), body: z.string().min(1) }).parse(await c.req.json());
    return c.json(await receiveText({ sid: `MOCK-${crypto.randomUUID().slice(0, 8)}`, ...b }));
  });
  api.post("/demo/customer/email", async (c) => {
    const b = z
      .object({
        from: z.string(),
        subject: z.string().default(""),
        body: z.string().min(1),
        inReplyTo: z.string().optional(),
        to: z.string().optional(),
      })
      .parse(await c.req.json());
    return c.json(
      await receiveEmail({ messageId: `<demo-${crypto.randomUUID().slice(0, 8)}@mail.example.com>`, ...b }),
    );
  });
  // Calls from the customer's phone. The browser does the speech; these carry the words.
  api.post("/demo/customer/call", async (c) => {
    const b = z.object({ from: z.string().min(3) }).parse(await c.req.json());
    return c.json(await calls.start(b.from));
  });
  api.get("/calls/:id", (c) => {
    const call = calls.get(c.req.param("id"));
    return call ? c.json(call) : c.json({ error: "not found" }, 404);
  });
  api.post("/calls/:id/say", async (c) => {
    const b = z.object({ text: z.string().max(2000) }).parse(await c.req.json());
    const r = await calls.say(c.req.param("id"), b.text);
    return c.json(r, r.ok ? 200 : 409);
  });
  api.post("/calls/:id/hangup", async (c) => c.json(await calls.hangUp(c.req.param("id"))));
  api.post("/calls/voicemail", async (c) => {
    const b = z
      .object({ from: z.string().min(3), body: z.string().min(1).max(4000) })
      .parse(await c.req.json());
    return c.json(await calls.voicemail(b.from, b.body));
  });
  api.get("/demo/customer/:phone/texts", async (c) =>
    c.json(sys.stores.sms.conversation(decodeURIComponent(c.req.param("phone")))),
  );
  api.get("/demo/customers", (c) =>
    c.json(core.vertical.crm.customers.map(({ id, name, phone, email }) => ({ id, name, phone, email }))),
  );

  api.get("/stats", async (c) => {
    const active = await core.db
      .select()
      .from(tasks)
      .where(and(inArray(tasks.state, ["queued", "running", "waiting"]), ne(tasks.agentId, "")));
    return c.json({ active: active.length });
  });

  app.route("/api", api);
  app.get(
    "/screens/:file",
    (c) => fileResponse(join(sys.screensDir, basename(c.req.param("file")))) ?? c.notFound(),
  );
  const dist = opts.webDist;
  if (dist && existsSync(dist)) {
    app.get("/*", (c) => {
      const path = normalize(join(dist, new URL(c.req.url).pathname));
      const inside = path.startsWith(dist) && existsSync(path) && statSync(path).isFile();
      return (inside ? fileResponse(path) : fileResponse(join(dist, "index.html"))) ?? c.notFound();
    });
  }
  return app;
}
