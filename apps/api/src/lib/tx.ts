import type { Db, Tx } from "../db/client";
import type { EventBus, EventInput } from "../harness/events";

/** Side effects collected inside a transaction and released only after it commits. */
export interface Fx {
  events: EventInput[];
  wake: boolean; // poke the runner: something became claimable
  after: (() => void | Promise<void>)[];
}

export interface TxCtx {
  tx: Tx;
  fx: Fx;
}

export class TxRunner {
  onWake: () => void = () => {};
  constructor(
    private db: Db,
    private bus: EventBus,
  ) {}

  /** Runs `fn` in a transaction, or joins the caller's transaction when one is passed. */
  async run<T>(fn: (c: TxCtx) => Promise<T>, outer?: TxCtx): Promise<T> {
    if (outer) return fn(outer);
    const fx: Fx = { events: [], wake: false, after: [] };
    const result = await this.db.transaction((tx) => fn({ tx, fx }));
    void this.bus.publish(fx.events);
    if (fx.wake) this.onWake();
    for (const a of fx.after) await a();
    return result;
  }
}
