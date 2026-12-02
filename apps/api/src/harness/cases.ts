import type { Case, Contact } from "@opsdeck/shared";
import { and, desc, eq, ne } from "drizzle-orm";
import type { Db } from "../db/client";
import { cases, users } from "../db/schema";
import { nextId } from "../db/seed";
import { type Clock, iso } from "../lib/clock";
import { toCase } from "../lib/mappers";
import type { TxCtx, TxRunner } from "../lib/tx";
import type { Chats } from "./chats";

/** A case is one piece of customer work with exactly one group chat. */
export class Cases {
  constructor(
    private db: Db,
    private txr: TxRunner,
    private clock: Clock,
    private chats: Chats,
  ) {}

  open(
    r: {
      title: string;
      contact: Contact;
      ownerAgentId: string;
      agentIds: string[];
      priority?: number;
      deadlineMs?: number | null;
    },
    outer?: TxCtx,
  ): Promise<Case> {
    return this.txr.run(async (c) => {
      const { id } = await nextId(c.tx, "C");
      const chatId = `case-${id}`;
      const staff = await c.tx.select({ id: users.id }).from(users);
      await this.chats.create(
        {
          id: chatId,
          kind: "group",
          title: r.title,
          caseId: id,
          agentIds: [...new Set([r.ownerAgentId, ...r.agentIds])],
          userIds: staff.map((u) => u.id),
        },
        c,
      );
      const now = this.clock.now();
      const [row] = await c.tx
        .insert(cases)
        .values({
          id,
          title: r.title,
          contact: r.contact,
          status: "open",
          chatId,
          ownerAgentId: r.ownerAgentId,
          priority: r.priority ?? 0,
          deadline: r.deadlineMs ? iso(r.deadlineMs) : null,
          createdAt: iso(now),
        })
        .returning();
      const kase = toCase(row!);
      c.fx.events.push({ type: "case.upserted", case: kase });
      return kase;
    }, outer);
  }

  update(id: string, patch: { status?: string; title?: string }, outer?: TxCtx): Promise<Case> {
    return this.txr.run(async (c) => {
      const set: Partial<typeof cases.$inferInsert> = {};
      if (patch.title) set.title = patch.title;
      if (patch.status) {
        set.status = patch.status;
        set.closedAt = patch.status === "closed" ? iso(this.clock.now()) : null;
      }
      const [row] = await c.tx.update(cases).set(set).where(eq(cases.id, id)).returning();
      const kase = toCase(row!);
      c.fx.events.push({ type: "case.upserted", case: kase });
      return kase;
    }, outer);
  }

  async get(id: string, c?: TxCtx) {
    const [row] = await (c?.tx ?? this.db).select().from(cases).where(eq(cases.id, id));
    return row ? toCase(row) : null;
  }

  async list() {
    return (await this.db.select().from(cases).orderBy(desc(cases.createdAt))).map(toCase);
  }

  /** A customer's cases that aren't closed, newest first. */
  async openFor(customerId: string, c?: TxCtx) {
    const rows = await (c?.tx ?? this.db)
      .select()
      .from(cases)
      .where(ne(cases.status, "closed"))
      .orderBy(desc(cases.createdAt));
    return rows.map(toCase).filter((k) => k.contact.customerId === customerId);
  }

  async latestFor(customerId: string, c?: TxCtx) {
    const rows = await (c?.tx ?? this.db).select().from(cases).orderBy(desc(cases.createdAt));
    return rows.map(toCase).find((k) => k.contact.customerId === customerId) ?? null;
  }

  async byChat(chatId: string) {
    const [row] = await this.db
      .select()
      .from(cases)
      .where(and(eq(cases.chatId, chatId)));
    return row ? toCase(row) : null;
  }
}
