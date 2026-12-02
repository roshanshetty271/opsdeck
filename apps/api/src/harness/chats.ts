import {
  type Author,
  type Channel,
  type Chat,
  directionFor,
  type MessageOrigin,
  type MessagePart,
} from "@opsdeck/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { chatMembers, chats, messages } from "../db/schema";
import { type Clock, iso } from "../lib/clock";
import { toChat, toMessage } from "../lib/mappers";
import type { TxCtx, TxRunner } from "../lib/tx";

export interface PostInput {
  chatId: string;
  author: Author;
  /** Where the message came from. The server derives its direction from this, never the model. */
  origin: MessageOrigin;
  parts: MessagePart[];
  channel?: Channel;
  taskId?: string | null;
  mentions?: string[];
  replyTo?: string | null;
  folded?: boolean;
  modelRole?: "user" | "assistant" | "tool" | null;
}

export class Chats {
  constructor(
    private db: Db,
    private txr: TxRunner,
    private clock: Clock,
  ) {}

  post(m: PostInput, outer?: TxCtx) {
    return this.txr.run(async (c) => {
      const [row] = await c.tx
        .insert(messages)
        .values({
          id: `m-${crypto.randomUUID()}`,
          chatId: m.chatId,
          author: m.author,
          channel: m.channel ?? "chat",
          direction: directionFor(m.origin),
          taskId: m.taskId ?? null,
          replyTo: m.replyTo ?? null,
          mentions: m.mentions ?? [],
          parts: m.parts,
          folded: m.folded ?? false,
          modelRole: m.modelRole ?? null,
          createdAt: iso(this.clock.now()),
        })
        .returning();
      const message = toMessage(row!);
      c.fx.events.push({ type: "message.created", message });
      return message;
    }, outer);
  }

  async get(chatId: string, c?: TxCtx): Promise<Chat | null> {
    const db = c?.tx ?? this.db;
    const [row] = await db.select().from(chats).where(eq(chats.id, chatId));
    if (!row) return null;
    const members = await db.select().from(chatMembers).where(eq(chatMembers.chatId, chatId));
    return toChat(row, members);
  }

  async list(): Promise<Chat[]> {
    const rows = await this.db.select().from(chats).orderBy(asc(chats.createdAt));
    const members = rows.length
      ? await this.db
          .select()
          .from(chatMembers)
          .where(
            inArray(
              chatMembers.chatId,
              rows.map((r) => r.id),
            ),
          )
      : [];
    return rows.map((r) =>
      toChat(
        r,
        members.filter((m) => m.chatId === r.id),
      ),
    );
  }

  create(
    chat: {
      id: string;
      kind: "direct" | "group";
      title: string;
      caseId?: string | null;
      agentIds: string[];
      userIds: string[];
    },
    outer?: TxCtx,
  ) {
    return this.txr.run(async (c) => {
      await c.tx.insert(chats).values({
        id: chat.id,
        kind: chat.kind,
        title: chat.title,
        caseId: chat.caseId ?? null,
        createdAt: iso(this.clock.now()),
      });
      for (const a of chat.agentIds)
        await c.tx
          .insert(chatMembers)
          .values({ chatId: chat.id, kind: "agent", memberId: a })
          .onConflictDoNothing();
      for (const u of chat.userIds)
        await c.tx
          .insert(chatMembers)
          .values({ chatId: chat.id, kind: "user", memberId: u })
          .onConflictDoNothing();
      const full = (await this.get(chat.id, c))!;
      c.fx.events.push({ type: "chat.upserted", chat: full });
      return full;
    }, outer);
  }

  /** Handing work to an agent outside the group adds it to the group. */
  ensureAgent(chatId: string, agentId: string, outer?: TxCtx) {
    return this.txr.run(async (c) => {
      const existing = await c.tx
        .select()
        .from(chatMembers)
        .where(
          and(
            eq(chatMembers.chatId, chatId),
            eq(chatMembers.kind, "agent"),
            eq(chatMembers.memberId, agentId),
          ),
        );
      if (existing.length) return false;
      await c.tx.insert(chatMembers).values({ chatId, kind: "agent", memberId: agentId });
      const full = await this.get(chatId, c);
      if (full) c.fx.events.push({ type: "chat.upserted", chat: full });
      return true;
    }, outer);
  }

  async messages(chatId: string, limit = 500) {
    const rows = await this.db
      .select()
      .from(messages)
      .where(eq(messages.chatId, chatId))
      .orderBy(asc(messages.seq))
      .limit(limit);
    return rows.map(toMessage);
  }

  /** A task's model history: its own messages that carry a model role, in order. */
  async taskHistory(taskId: string, c?: TxCtx) {
    const rows = await (c?.tx ?? this.db)
      .select()
      .from(messages)
      .where(eq(messages.taskId, taskId))
      .orderBy(asc(messages.seq));
    return rows
      .filter((r) => r.modelRole)
      .map((r) => ({ role: r.modelRole as "user" | "assistant" | "tool", message: toMessage(r) }));
  }
}
