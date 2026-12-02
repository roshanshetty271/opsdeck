import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Core } from "../core";
import { agents, cases, memories, tasks } from "../db/schema";
import type { CallCtx } from "../gateway/gateway";
import { iso } from "../lib/clock";
import type { ToolImpl } from "./registry";

const internal = (
  name: string,
  description: string,
  schema: z.ZodObject,
  call: ToolImpl["call"],
): ToolImpl => ({
  def: {
    name,
    server: "internal",
    description,
    inputSchema: z.toJSONSchema(schema) as Record<string, unknown>,
  },
  schema,
  call,
});

/** OpsDeck's own tools. They still go through the gateway like any other tool (harness rule 1). */
export function registerInternalTools(core: Core) {
  const r = core.tools;

  r.register(
    internal(
      "handoff",
      "Hand a piece of work to a teammate with a short, complete brief. Use depends_on to make it wait for another task's verified result (a task ID, or the name of a teammate you hand off to in this same turn).",
      z.object({
        to: z.string(),
        brief: z.string().min(10),
        title: z.string().max(80).optional(),
        depends_on: z.array(z.string()).optional(),
      }),
      async (args, _meta, raw) => {
        const ctx = raw as CallCtx;
        const a = args as { to: string; brief: string; title?: string; depends_on?: string[] };
        const [target] = await core.db.select().from(agents).where(eq(agents.id, a.to));
        if (!target) return { ok: false, text: `No teammate called ${a.to}.`, code: "not_found" };
        // depends_on may name a teammate handed work earlier in this turn: use that child task.
        const deps: string[] = [];
        for (const d of a.depends_on ?? []) {
          if (/^T-\d+$/.test(d)) deps.push(d);
          else {
            const [kid] = await core.db
              .select({ id: tasks.id })
              .from(tasks)
              .where(
                and(
                  eq(tasks.parentId, ctx.task.id),
                  eq(tasks.agentId, d),
                  inArray(tasks.state, ["queued", "running", "waiting"]),
                ),
              )
              .orderBy(desc(tasks.num))
              .limit(1);
            if (!kid)
              return {
                ok: false,
                text: `depends_on "${d}": you haven't handed work to ${d} yet.`,
                code: "bad_dependency",
              };
            deps.push(kid.id);
          }
        }
        const child = await core.txr.run(async (c) => {
          const t = await core.scheduler.createTask(
            {
              agentId: a.to,
              chatId: ctx.task.chatId,
              caseId: ctx.task.caseId,
              parentId: ctx.task.id,
              dependsOn: deps,
              title: a.title ?? a.brief.slice(0, 60),
              brief: a.brief,
              requestedBy: { kind: "agent", id: ctx.task.agentId },
            },
            c,
          );
          await core.chats.ensureAgent(ctx.task.chatId, a.to, c);
          await core.chats.post(
            {
              chatId: ctx.task.chatId,
              author: { kind: "agent", id: ctx.task.agentId },
              origin: "agent",
              taskId: t.id,
              mentions: [a.to],
              parts: [
                { type: "handoff", to: a.to, taskId: t.id, brief: a.brief },
                { type: "task_card", taskId: t.id },
              ],
            },
            c,
          );
          return t;
        });
        const after = deps.length ? ` It starts after ${deps.join(", ")} finishes.` : "";
        return {
          ok: true,
          text: `Handed to ${target.name} as ${child.id}.${after}`,
          data: { taskId: child.id, to: a.to },
        };
      },
    ),
  );

  r.register(
    internal(
      "update_case",
      "Update the case you're working on: its status (open, waiting, closed) or title.",
      z.object({
        status: z.enum(["open", "waiting", "closed"]).optional(),
        title: z.string().max(80).optional(),
      }),
      async (args, _meta, raw) => {
        const ctx = raw as CallCtx;
        if (!ctx.task.caseId) return { ok: false, text: "This task isn't part of a case.", code: "no_case" };
        const a = args as { status?: string; title?: string };
        const updated = await core.cases.update(ctx.task.caseId, { status: a.status, title: a.title });
        if (updated.status === "closed") await core.receipts.issue(updated.id);
        return {
          ok: true,
          text: `Case ${updated.id} is ${updated.status}.`,
          data: { caseId: updated.id, status: updated.status },
        };
      },
    ),
  );

  r.register(
    internal(
      "remember_customer_fact",
      "Remember a durable fact about a customer for future work (a preference, a household detail).",
      z.object({ customer_id: z.string(), fact: z.string().min(3).max(500) }),
      async (args, _meta, raw) => {
        const ctx = raw as CallCtx;
        const a = args as { customer_id: string; fact: string };
        await core.db.insert(memories).values({
          customerId: a.customer_id,
          fact: a.fact,
          source: ctx.task.id,
          createdAt: iso(core.clock.now()),
        });
        return { ok: true, text: "Remembered.", data: {} };
      },
    ),
  );

  r.register(
    internal(
      "recall_customer",
      "Recall what OpsDeck remembers about a customer.",
      z.object({ customer_id: z.string() }),
      async (args) => {
        const rows = await core.db
          .select()
          .from(memories)
          .where(eq(memories.customerId, (args as { customer_id: string }).customer_id));
        return {
          ok: true,
          text: rows.length ? rows.map((m) => `- ${m.fact}`).join("\n") : "Nothing remembered yet.",
          data: { facts: rows.map((m) => m.fact) },
        };
      },
    ),
  );

  r.register(
    internal(
      "search_past_cases",
      "Search closed and open cases by words in their titles.",
      z.object({ query: z.string().min(1) }),
      async (args) => {
        const q = (args as { query: string }).query.toLowerCase();
        const rows = (await core.db.select().from(cases)).filter((c) => c.title.toLowerCase().includes(q));
        return {
          ok: true,
          text: rows.map((c) => `${c.id}: ${c.title} (${c.status})`).join("\n") || "No matching cases.",
          data: { cases: rows.map((c) => ({ id: c.id, title: c.title, status: c.status })) },
        };
      },
    ),
  );
}
