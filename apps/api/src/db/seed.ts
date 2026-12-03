import type { Vertical } from "@opsdeck/verticals";
import { eq, sql } from "drizzle-orm";
import type { Db } from "./client";
import { agents, chatMembers, chats, settings, toolPolicies, users } from "./schema";

export const directChatId = (agentId: string) => `dm-${agentId}`;

/** Settings key: seeded agents an admin has edited. The seed leaves their profiles alone. */
export const CUSTOMIZED_KEY = "agents.customized";

/**
 * Idempotent: safe to run on every boot. Seeds OpsDeck's own tables only; each outside system
 * (CRM, portal, documents, mail) seeds itself from the same vertical.
 */
export async function seed(db: Db, v: Vertical) {
  await db.transaction(async (tx) => {
    await tx
      .insert(settings)
      .values({ key: "vertical", value: v.id })
      .onConflictDoUpdate({ target: settings.key, set: { value: v.id } });
    await tx
      .insert(settings)
      .values({ key: "branding", value: { product: v.labels.product, color: "#1a1917", logo: null } })
      .onConflictDoNothing();

    for (const u of v.users) {
      await tx
        .insert(users)
        .values({ id: u.id, name: u.name, role: u.role, avatar: u.avatar ?? null })
        .onConflictDoUpdate({ target: users.id, set: { name: u.name, role: u.role } });
    }

    // Agents an admin has edited keep their profile; the rest follow the vertical's definition.
    const [cust] = await tx.select().from(settings).where(eq(settings.key, CUSTOMIZED_KEY));
    const customized = new Set((cust?.value as string[] | undefined) ?? []);
    // Tools an admin gave agents from servers added by URL survive a restart; everything else
    // comes from the vertical template.
    const added = new Set(
      (await tx.select().from(toolPolicies)).filter((p) => p.server !== "builtin").map((p) => p.tool),
    );
    const current = new Map((await tx.select().from(agents)).map((a) => [a.id, a.tools]));
    for (const a of v.agents) {
      const extra = (current.get(a.id) ?? []).filter((t) => added.has(t) && !a.tools.includes(t));
      const row = {
        id: a.id,
        role: a.role,
        name: a.name,
        job: a.job,
        avatar: a.avatar,
        color: a.color,
        instructions: a.instructions,
        tools: [...a.tools, ...extra],
        handoffTargets: a.handoffTargets,
        capacity: a.capacity,
        model: a.model,
        pinned: a.pinned,
        agui: a.agui,
      };
      if (customized.has(a.id)) await tx.insert(agents).values(row).onConflictDoNothing();
      else await tx.insert(agents).values(row).onConflictDoUpdate({ target: agents.id, set: row });

      const chatId = directChatId(a.id);
      await tx.insert(chats).values({ id: chatId, kind: "direct", title: a.name }).onConflictDoNothing();
      await tx.insert(chatMembers).values({ chatId, kind: "agent", memberId: a.id }).onConflictDoNothing();
      for (const u of v.users)
        await tx.insert(chatMembers).values({ chatId, kind: "user", memberId: u.id }).onConflictDoNothing();
    }

    for (const p of v.policies) {
      const row = {
        tool: p.tool,
        server: "builtin",
        reviewStatus: p.reviewStatus,
        risk: p.risk,
        mode: p.mode,
        conditions: p.conditions,
        minApproverRole: p.minApproverRole,
        protection: p.protection,
      };
      await tx.insert(toolPolicies).values(row).onConflictDoUpdate({ target: toolPolicies.tool, set: row });
    }
  });
}

export async function nextId(
  db: Pick<Db, "execute">,
  prefix: "T" | "C" | "A",
): Promise<{ id: string; num: number }> {
  const seqName = { T: "task_seq", C: "case_seq", A: "approval_seq" }[prefix];
  const res = await db.execute(sql.raw(`select nextval('${seqName}')::int as n`));
  const rows = (res as unknown as { rows: { n: number }[] }).rows;
  const n = Number(rows[0]!.n);
  return { id: `${prefix}-${n}`, num: n };
}
