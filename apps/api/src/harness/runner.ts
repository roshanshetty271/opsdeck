import type { Task } from "@opsdeck/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { Core } from "../core";
import { agents, tasks } from "../db/schema";
import { SimulatedCrash } from "../gateway/gateway";
import type { AgentLoop } from "./loop";
import { HEARTBEAT_EVERY_MS } from "./scheduler";

const LABELS: Record<string, string> = {
  portal: "Browsing",
  phone: "Working",
  comms: "Writing",
  intake: "Researching",
  lead: "Planning",
};

/**
 * Claims runnable tasks and runs them step by step, heartbeating their leases. Several tasks
 * run at once (one per agent slot and chat turn). A crash leaves leases to expire.
 */
export class Runner {
  readonly worker = `w-${crypto.randomUUID().slice(0, 8)}`;
  private active = new Map<string, Promise<void>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking: Promise<void> | null = null;
  private pokes = 0;

  constructor(
    private core: Core,
    private loop: AgentLoop,
    private opts: { heartbeatMs?: number; pollMs?: number } = {},
  ) {
    core.txr.onWake = () => this.poke();
    // A run publishes its agent's status when it ends. A waiting task can also end without a
    // run (cancelled, or its dependency failed): refresh the status then too, or the agent
    // would show "Waiting" until it next works.
    core.bus.subscribe((e) => {
      if (e.type !== "task.upserted" || this.active.has(e.task.id)) return;
      if (["done", "failed", "cancelled"].includes(e.task.state))
        void this.status(e.task.agentId).catch(() => undefined);
    });
  }

  start() {
    this.timer = setInterval(() => this.poke(), this.opts.pollMs ?? 500);
    this.poke();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await Promise.allSettled(this.active.values());
  }

  poke() {
    this.pokes++;
    if (!this.ticking) this.ticking = this.tick().finally(() => (this.ticking = null));
  }

  private async tick() {
    do {
      this.pokes = 0;
      await this.core.scheduler.reapExpired();
      for (;;) {
        const t = await this.core.scheduler.claimNext(this.worker);
        if (!t) break;
        this.active.set(t.id, this.run(t));
      }
    } while (this.pokes > 0);
  }

  private async run(task: Task) {
    const { core } = this;
    const ctx = { task, worker: this.worker };
    await this.status(task.agentId);
    const hb = setInterval(
      () => void core.scheduler.heartbeat(task.id, this.worker),
      this.opts.heartbeatMs ?? HEARTBEAT_EVERY_MS,
    );
    let crashed = false;
    try {
      for (;;) {
        const out = await this.loop.step(ctx);
        if (out === "stop") break;
        if (!(await core.scheduler.holds(task.id, this.worker))) break; // lost the leases: stop
      }
    } catch (e) {
      if (e instanceof SimulatedCrash) {
        crashed = true; // a dead worker records nothing; its leases expire and recovery takes over
      } else {
        console.error(`task ${task.id} failed`, e);
        const cur = await core.scheduler.row(task.id);
        if (cur?.state === "running")
          await this.loop.failTask(
            (await core.scheduler.get(task.id))!,
            `Internal error: ${(e as Error).message}`,
          );
      }
    } finally {
      clearInterval(hb);
      this.active.delete(task.id);
      if (!crashed) {
        await this.status(task.agentId);
        this.poke();
      }
    }
  }

  /** Publish an agent's one-word status from its tasks. */
  async status(agentId: string) {
    const { core } = this;
    const [a] = await core.db.select().from(agents).where(eq(agents.id, agentId));
    const rows = await core.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.agentId, agentId), inArray(tasks.state, ["running", "waiting"])));
    const running = rows.find((r) => r.state === "running");
    const waiting = rows.find((r) => r.state === "waiting");
    // Between a caller's sentences Phone's task waits for them, but Phone is still on the call.
    const onCall = core.callHooks?.onCall(agentId) ?? false;
    const status = onCall ? "on_call" : running ? "working" : waiting ? "waiting" : "idle";
    const label = onCall
      ? "On a call"
      : running
        ? (LABELS[a?.role ?? ""] ?? "Working")
        : waiting
          ? "Waiting"
          : "Idle";
    await core.bus.publish([
      { type: "agent.status", agentId, status, taskId: running?.id ?? waiting?.id ?? null, label },
    ]);
  }

  /** For tests: run until nothing is claimable and nothing is running. */
  async drain(maxMs = 60_000) {
    const end = Date.now() + maxMs;
    for (;;) {
      this.poke();
      await this.ticking;
      if (!this.active.size) {
        await this.core.scheduler.reapExpired();
        const next = await this.core.scheduler.claimNext(this.worker);
        if (!next) break;
        this.active.set(next.id, this.run(next));
      }
      await Promise.race([...this.active.values(), new Promise((r) => setTimeout(r, 20))]);
      if (Date.now() > end) throw new Error("drain timed out");
    }
    await this.core.bus.flush();
  }
}
