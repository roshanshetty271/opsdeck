import type { Receipt } from "@opsdeck/shared";
import { eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { approvals, cases, messages, receipts, runs, tasks, toolExecutions } from "../db/schema";
import { type Clock, iso } from "../lib/clock";
import type { TxRunner } from "../lib/tx";
import type { ToolRegistry } from "../tools/registry";
import type { Chats } from "./chats";

const SYSTEM_LABELS: Record<string, string> = {
  crm: "CRM",
  email: "Email",
  messaging: "Texts",
  docs: "Documents",
  portal: "Portal",
};
const EXTERNAL_COST: Record<string, number> = { send_sms: 0.0083 }; // a US text on Twilio, list price

/** Every number on a receipt comes from stored rows, never from the model. */
export class Receipts {
  constructor(
    private db: Db,
    private txr: TxRunner,
    private clock: Clock,
    private chats: Chats,
    private tools: ToolRegistry,
    private portalLabel: string,
    private isMock: () => boolean,
  ) {}

  async forCase(caseId: string): Promise<Receipt> {
    const [k] = await this.db.select().from(cases).where(eq(cases.id, caseId));
    const ts = await this.db.select().from(tasks).where(eq(tasks.caseId, caseId));
    const ids = ts.map((t) => t.id);
    const rs = ids.length ? await this.db.select().from(runs).where(inArray(runs.taskId, ids)) : [];
    const js = ids.length
      ? await this.db.select().from(toolExecutions).where(inArray(toolExecutions.taskId, ids))
      : [];
    const as = ids.length ? await this.db.select().from(approvals).where(inArray(approvals.taskId, ids)) : [];
    const ms = ids.length ? await this.db.select().from(messages).where(inArray(messages.taskId, ids)) : [];

    const servers = new Set<string>();
    for (const m of ms)
      for (const p of m.parts as { type: string; result?: { tool: string; status: string } }[])
        if (p.type === "tool_result" && p.result?.status === "success") {
          const s = this.tools.get(p.result.tool)?.def.server;
          if (s && SYSTEM_LABELS[s]) servers.add(s === "portal" ? this.portalLabel : SYSTEM_LABELS[s]!);
        }
    const writes = js.filter((j) => j.status === "succeeded");
    const receipt: Receipt = {
      id: `R-${caseId}`,
      caseId,
      taskIds: ids.length ? ids : ["T-0"],
      systems: [...servers].sort(),
      approvals: as.filter((a) => a.status === "executed" || a.status === "approved").length,
      writes: writes.length,
      handoffs: ts.filter((t) => t.parentId).length,
      modelCalls: rs.length,
      retries: rs.reduce((a, r) => a + r.retries, 0),
      tokens: {
        input: rs.reduce((a, r) => a + r.inputTokens, 0),
        cachedInput: rs.reduce((a, r) => a + r.cachedInputTokens, 0),
        output: rs.reduce((a, r) => a + r.outputTokens, 0),
      },
      modelCostUsd: Number(rs.reduce((a, r) => a + r.costUsd, 0).toFixed(6)),
      externalCostUsd: Number(writes.reduce((a, w) => a + (EXTERNAL_COST[w.tool] ?? 0), 0).toFixed(4)),
      durationMs: Math.max(0, this.clock.now() - Date.parse(k!.createdAt)),
      mock: this.isMock(),
      createdAt: iso(this.clock.now()),
    };
    return receipt;
  }

  /** Close out a case with its receipt, posted in the case chat. */
  async issue(caseId: string) {
    const receipt = await this.forCase(caseId);
    const [k] = await this.db.select().from(cases).where(eq(cases.id, caseId));
    await this.txr.run(async (c) => {
      await c.tx
        .insert(receipts)
        .values({ id: receipt.id, caseId, body: receipt, createdAt: receipt.createdAt })
        .onConflictDoUpdate({ target: receipts.id, set: { body: receipt } });
      await this.chats.post(
        {
          chatId: k!.chatId,
          author: { kind: "agent", id: k!.ownerAgentId },
          origin: "agent",
          parts: [{ type: "receipt", receiptId: receipt.id }],
        },
        c,
      );
      c.fx.events.push({ type: "receipt.created", receipt });
    });
    return receipt;
  }

  async get(id: string) {
    const [r] = await this.db.select().from(receipts).where(eq(receipts.id, id));
    return (r?.body as Receipt) ?? null;
  }

  async all() {
    return (await this.db.select().from(receipts)).map((r) => r.body as Receipt);
  }
}
