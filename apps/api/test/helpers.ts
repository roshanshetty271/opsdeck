import { insurance, type Vertical } from "@opsdeck/verticals";
import { eq } from "drizzle-orm";
import pg from "pg";
import { Core } from "../src/core";
import { openDb } from "../src/db/client";
import { agents } from "../src/db/schema";
import { seed } from "../src/db/seed";
import type { NewTask } from "../src/harness/scheduler";
import { FakeClock } from "../src/lib/clock";

/**
 * PGlite by default. Set OPSDECK_TEST_DATABASE_URL to run against real Postgres, where the
 * concurrency tests exercise real parallel transactions. Each test gets a fresh schema.
 */
async function freshDb() {
  const url = process.env.OPSDECK_TEST_DATABASE_URL;
  if (!url) return openDb();
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  await pool.query(
    "drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;",
  );
  await pool.end();
  return openDb({ url });
}

export async function makeTestCore(vertical: Vertical = insurance) {
  const h = await freshDb();
  await seed(h.db, vertical);
  const clock = new FakeClock();
  const core = new Core({ db: h.db, clock, vertical });
  let n = 0;
  return {
    core,
    db: h.db,
    clock,
    scheduler: core.scheduler,
    task: (t: Partial<NewTask> & Pick<NewTask, "agentId" | "chatId">) =>
      core.scheduler.createTask({
        title: `task ${++n}`,
        brief: "test",
        requestedBy: { kind: "system", id: "test" },
        ...t,
      }),
    setCapacity: (agentId: string, capacity: number) =>
      h.db.update(agents).set({ capacity }).where(eq(agents.id, agentId)),
    close: async () => {
      await core.bus.flush();
      await h.close();
    },
  };
}
export type TestCore = Awaited<ReturnType<typeof makeTestCore>>;
