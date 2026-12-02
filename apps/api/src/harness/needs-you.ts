import type { NeedsYouItem } from "@opsdeck/shared";
import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { approvals, needsYou } from "../db/schema";
import { type Clock, iso } from "../lib/clock";
import type { TxCtx, TxRunner } from "../lib/tx";

type Payload<K extends NeedsYouItem["kind"]> = Omit<
  Extract<NeedsYouItem, { kind: K }>,
  "kind" | "id" | "createdAt"
>;

/** Everything waiting on a person, pinned at the top of the sidebar. */
export class NeedsYou {
  constructor(
    private db: Db,
    private txr: TxRunner,
    private clock: Clock,
  ) {}

  add<K extends Exclude<NeedsYouItem["kind"], "approval">>(
    kind: K,
    id: string,
    payload: Payload<K>,
    outer?: TxCtx,
  ) {
    return this.txr.run(async (c) => {
      await c.tx
        .insert(needsYou)
        .values({ id, kind, payload, createdAt: iso(this.clock.now()) })
        .onConflictDoNothing();
      await this.announce(c);
    }, outer);
  }

  resolve(id: string, resolution: unknown, outer?: TxCtx) {
    return this.txr.run(async (c) => {
      const [row] = await c.tx
        .update(needsYou)
        .set({ resolved: true, resolution })
        .where(eq(needsYou.id, id))
        .returning();
      await this.announce(c);
      return row ?? null;
    }, outer);
  }

  async get(id: string, c?: TxCtx) {
    const [row] = await (c?.tx ?? this.db).select().from(needsYou).where(eq(needsYou.id, id));
    return row ?? null;
  }

  async list(c?: TxCtx): Promise<NeedsYouItem[]> {
    const db = c?.tx ?? this.db;
    const pending = await db
      .select()
      .from(approvals)
      .where(eq(approvals.status, "pending"))
      .orderBy(asc(approvals.createdAt));
    const rows = await db
      .select()
      .from(needsYou)
      .where(eq(needsYou.resolved, false))
      .orderBy(asc(needsYou.createdAt));
    return [
      ...pending.map((a) => ({
        kind: "approval" as const,
        id: `ny-${a.id}`,
        approvalId: a.id,
        chatId: a.chatId,
        summary: a.summary,
        createdAt: new Date(a.createdAt).toISOString(),
      })),
      ...rows.map(
        (r) =>
          ({
            ...(r.payload as object),
            kind: r.kind,
            id: r.id,
            createdAt: new Date(r.createdAt).toISOString(),
          }) as NeedsYouItem,
      ),
    ];
  }

  /** Re-send the whole list; it's short, and the UI never has to merge. */
  async announce(c: TxCtx) {
    c.fx.events.push({ type: "needs_you.updated", items: await this.list(c) });
  }
}
