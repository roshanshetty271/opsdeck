import type { Vertical } from "@opsdeck/verticals";
import type { Db } from "./db/client";
import { EventBus } from "./harness/events";
import { Scheduler } from "./harness/scheduler";
import type { Clock } from "./lib/clock";
import { TxRunner } from "./lib/tx";

export interface CoreDeps {
  db: Db;
  clock: Clock;
  vertical: Vertical;
}

/** Everything the harness needs, wired once. Routes, the runner and tests all use this. */
export class Core {
  readonly db: Db;
  readonly clock: Clock;
  readonly vertical: Vertical;
  readonly bus: EventBus;
  readonly txr: TxRunner;
  readonly scheduler: Scheduler;

  constructor(d: CoreDeps) {
    this.db = d.db;
    this.clock = d.clock;
    this.vertical = d.vertical;
    this.bus = new EventBus(d.db, d.clock);
    this.txr = new TxRunner(d.db, this.bus);
    this.scheduler = new Scheduler(d.db, this.txr, d.clock);
  }
}
