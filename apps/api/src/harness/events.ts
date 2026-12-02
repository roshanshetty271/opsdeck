import type { RunEvent } from "@opsdeck/shared";
import { asc, gt } from "drizzle-orm";
import type { Db } from "../db/client";
import { runEvents } from "../db/schema";
import type { Clock } from "../lib/clock";
import { iso } from "../lib/clock";

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
export type EventInput = DistributiveOmit<RunEvent, "seq" | "at">;

/**
 * The UI's event stream. Events are written after their transaction commits, one at a time,
 * so sequence order matches commit order and a reconnecting client can replay from its last seq.
 */
export class EventBus {
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(e: RunEvent) => void>();

  constructor(
    private db: Db,
    private clock: Clock,
  ) {}

  publish(events: EventInput[]) {
    if (!events.length) return this.queue;
    this.queue = this.queue.then(async () => {
      for (const e of events) {
        const at = iso(this.clock.now());
        const [row] = await this.db
          .insert(runEvents)
          .values({ type: e.type, payload: e })
          .returning({ seq: runEvents.seq });
        const full = { ...e, seq: row!.seq, at } as RunEvent;
        for (const l of this.listeners) l(full);
      }
    });
    return this.queue;
  }

  /** Wait until everything published so far is stored and delivered. */
  flush() {
    return this.queue;
  }

  subscribe(fn: (e: RunEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async since(seq: number, limit = 1000): Promise<RunEvent[]> {
    const rows = await this.db
      .select()
      .from(runEvents)
      .where(gt(runEvents.seq, seq))
      .orderBy(asc(runEvents.seq))
      .limit(limit);
    return rows.map((r) => ({ ...(r.payload as object), seq: r.seq, at: r.createdAt }) as RunEvent);
  }
}
