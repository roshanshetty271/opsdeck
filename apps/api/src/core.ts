import { portalTheme, type Vertical } from "@opsdeck/verticals";
import type { Db } from "./db/client";
import { Approvals } from "./gateway/approvals";
import { Gateway } from "./gateway/gateway";
import { Journal } from "./gateway/journal";
import type { ContactFacts, PolicyLookups } from "./gateway/policy";
import { Cases } from "./harness/cases";
import { Chats } from "./harness/chats";
import { EventBus } from "./harness/events";
import { NeedsYou } from "./harness/needs-you";
import { Receipts } from "./harness/receipts";
import { Scheduler } from "./harness/scheduler";
import type { Clock } from "./lib/clock";
import { TxRunner } from "./lib/tx";
import { registerInternalTools } from "./tools/internal";
import { ToolRegistry } from "./tools/registry";

/**
 * Live calls, registered by the call channel. The loop asks it whether a task is a call in
 * progress: a call's replies are spoken, it waits for the caller instead of finishing, and its
 * handoffs don't put the caller on hold.
 */
export interface CallHooks {
  live(taskId: string): { callId: string; to: string } | null;
  spoken(taskId: string, text: string): Promise<void>;
  /** After a reply with no tool calls: "continue" if the caller said more meanwhile, else wait. */
  afterTurn(taskId: string): Promise<"continue" | "stop">;
  onCall(agentId: string): boolean;
}

export interface CoreDeps {
  db: Db;
  clock: Clock;
  vertical: Vertical;
  replyDomain?: string;
}

/** Everything the harness needs, wired once. Routes, the runner and tests all use this. */
export class Core {
  readonly db: Db;
  readonly clock: Clock;
  readonly vertical: Vertical;
  readonly bus: EventBus;
  readonly txr: TxRunner;
  readonly scheduler: Scheduler;
  readonly tools: ToolRegistry;
  readonly chats: Chats;
  readonly cases: Cases;
  readonly needsYou: NeedsYou;
  readonly approvals: Approvals;
  readonly journal: Journal;
  readonly gateway: Gateway;
  readonly lookups: PolicyLookups;
  readonly receipts: Receipts;
  /** Set by the system once the model is known: receipts mark mock-mode costs as illustrative. */
  mockModel = true;
  /** Set by the call channel when the API starts. */
  callHooks: CallHooks | null = null;

  constructor(d: CoreDeps) {
    this.db = d.db;
    this.clock = d.clock;
    this.vertical = d.vertical;
    this.bus = new EventBus(d.db, d.clock);
    this.txr = new TxRunner(d.db, this.bus);
    this.scheduler = new Scheduler(d.db, this.txr, d.clock);
    this.tools = new ToolRegistry();
    this.chats = new Chats(d.db, this.txr, d.clock);
    this.cases = new Cases(d.db, this.txr, d.clock, this.chats);
    this.needsYou = new NeedsYou(d.db, this.txr, d.clock);
    this.lookups = {
      now: () => this.clock.now(),
      contact: async (value) => {
        const t = this.tools.get("lookup_contact");
        if (!t) return null;
        const out = await t.call({ contact: value }, {});
        const cust = out.ok ? (out.data.customer as ContactFacts | null) : null;
        return cust;
      },
    };
    this.approvals = new Approvals({
      db: d.db,
      txr: this.txr,
      clock: d.clock,
      chats: this.chats,
      needsYou: this.needsYou,
      scheduler: this.scheduler,
      tools: this.tools,
      lookups: this.lookups,
      filing: portalTheme(d.vertical).filing,
    });
    this.journal = new Journal(d.db, this.txr, d.clock, this.needsYou, this.scheduler);
    this.gateway = new Gateway({
      db: d.db,
      txr: this.txr,
      clock: d.clock,
      tools: this.tools,
      approvals: this.approvals,
      journal: this.journal,
      scheduler: this.scheduler,
      needsYou: this.needsYou,
      lookups: this.lookups,
      replyDomain: d.replyDomain ?? "opsdeck.local",
    });
    this.scheduler.hooks.onCancelled = (c, taskId) =>
      this.approvals.invalidateForTask(c, taskId, "task_cancelled", "the task was cancelled");
    this.receipts = new Receipts(
      d.db,
      this.txr,
      d.clock,
      this.chats,
      this.tools,
      d.vertical.labels.portal,
      () => this.mockModel,
    );
    registerInternalTools(this);
  }
}
