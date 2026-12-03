import { type Case, caseFromReplyAddress, type InboundMessage, type LinkDecision } from "@opsdeck/shared";
import { eq, inArray } from "drizzle-orm";
import type { Core } from "../core";
import { inboundMessages, messages } from "../db/schema";
import type { Router } from "../harness/router";
import { clip, topic } from "../lib/text";

interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
}

/**
 * Inbound messages (PLAN section 3): deduplicate, then join a case when the link is clear,
 * attach messages that need no action, ask when the customer has several open cases, and
 * otherwise open a new case. Only ingestion creates messages from the customer.
 */
export class Ingest {
  constructor(
    private core: Core,
    private router: Router,
  ) {}

  private async customer(from: string): Promise<Customer> {
    const t = this.core.tools.get("lookup_contact");
    const out = t ? await t.call({ contact: from }, {}) : null;
    const c = out?.ok ? (out.data.customer as Customer | null) : null;
    if (c) return c;
    const isPhone = from.startsWith("+");
    return { id: `unknown:${from}`, name: from, email: isPhone ? null : from, phone: isPhone ? from : null };
  }

  async receive(
    m: InboundMessage,
  ): Promise<{ decision: LinkDecision; inboundId: number | null; caseId: string | null }> {
    const { core } = this;
    const [row] = await core.db
      .insert(inboundMessages)
      .values({
        channel: m.channel,
        sourceId: m.sourceId,
        fromAddress: m.from,
        toAddress: m.to,
        subject: m.subject,
        body: m.body,
        inReplyTo: m.inReplyTo,
        references: m.references,
        receivedAt: m.receivedAt,
        raw: m,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return { decision: { action: "duplicate" }, inboundId: null, caseId: null };

    const cust = await this.customer(m.from);
    const linked = await this.linkedCase(m);
    const needsAction = await this.router.needsAction(m.body);

    if (!needsAction) {
      const target = linked?.kase ?? (await core.cases.latestFor(cust.id));
      if (target) {
        await this.postCustomer(target, m, cust, row.id, "no_action");
        return { decision: { action: "attach", caseId: target.id }, inboundId: row.id, caseId: target.id };
      }
    }
    if (linked) {
      await this.join(linked.kase, m, cust, row.id);
      return {
        decision: { action: "join", caseId: linked.kase.id, via: linked.via },
        inboundId: row.id,
        caseId: linked.kase.id,
      };
    }
    const open = await core.cases.openFor(cust.id);
    if (open.length === 1) {
      await this.join(open[0]!, m, cust, row.id);
      return {
        decision: { action: "join", caseId: open[0]!.id, via: "only_open_case" },
        inboundId: row.id,
        caseId: open[0]!.id,
      };
    }
    if (open.length > 1) {
      const suggested = open[0]!.id;
      await core.db
        .update(inboundMessages)
        .set({ classification: "unlinked" })
        .where(eq(inboundMessages.id, row.id));
      await core.needsYou.add("which_case", `ny-in-${row.id}`, {
        inboundId: row.id,
        from: `${cust.name} (${m.from})`,
        preview: clip(m.body, 140),
        candidates: open.map((k) => ({ caseId: k.id, title: k.title })),
        suggested,
      });
      return {
        decision: { action: "ask", candidates: open.map((k) => k.id), suggested },
        inboundId: row.id,
        caseId: null,
      };
    }
    const kase = await this.openCase(m, cust, row.id);
    return { decision: { action: "open" }, inboundId: row.id, caseId: kase.id };
  }

  /** A case-tagged reply-to address, or thread headers naming a message we sent. */
  private async linkedCase(
    m: InboundMessage,
  ): Promise<{ kase: Case; via: "reply_tag" | "thread_headers" } | null> {
    const tagged = caseFromReplyAddress(m.to);
    if (tagged) {
      const k = await this.core.cases.get(tagged);
      if (k) return { kase: k, via: "reply_tag" };
    }
    const ids = [m.inReplyTo, ...m.references].filter((x): x is string => !!x);
    if (ids.length) {
      const sent = await this.core.db.select().from(messages).where(eq(messages.direction, "to_customer"));
      for (const s of sent) {
        const ext = (s.parts as { type: string; externalId?: string }[]).find(
          (p) => p.type === "delivery",
        )?.externalId;
        if (ext && ids.includes(ext)) {
          const k = await this.core.cases.byChat(s.chatId);
          if (k) return { kase: k, via: "thread_headers" };
        }
      }
    }
    return null;
  }

  private async postCustomer(
    kase: Case,
    m: InboundMessage,
    cust: Customer,
    inboundId: number,
    classification: string,
  ) {
    const msg = await this.core.chats.post({
      chatId: kase.chatId,
      author: { kind: "customer", id: cust.id, name: cust.name },
      origin: "ingest",
      channel: m.channel,
      parts: [
        { type: "text", text: m.subject && m.channel === "email" ? `${m.subject}\n\n${m.body}` : m.body },
      ],
    });
    await this.core.db
      .update(inboundMessages)
      .set({ classification, caseId: kase.id, messageId: msg.id })
      .where(eq(inboundMessages.id, inboundId));
    return msg;
  }

  private async join(kase: Case, m: InboundMessage, cust: Customer, inboundId: number) {
    const { core } = this;
    if (kase.status === "closed") await core.cases.update(kase.id, { status: "open" });
    const msg = await this.postCustomer(kase, m, cust, inboundId, "needs_action");
    await core.scheduler.createTask({
      agentId: kase.ownerAgentId,
      chatId: kase.chatId,
      caseId: kase.id,
      title: `Reply from ${cust.name}`,
      requestedBy: { kind: "customer", id: cust.id },
      brief: `New ${m.channel === "email" ? "email" : m.channel} from ${cust.name} (${cust.id}) in this case: "${m.body}"`,
      priority: kase.priority,
    });
    return msg;
  }

  /**
   * A live call: deduplicate, then join the caller's newest open case or open one. A caller can't
   * wait on a "which case?" question, so several open cases join the newest and Phone asks.
   * Returns null for a duplicate (a provider retrying its webhook).
   */
  async callCase(m: InboundMessage) {
    const { core } = this;
    const [row] = await core.db
      .insert(inboundMessages)
      .values({
        channel: m.channel,
        sourceId: m.sourceId,
        fromAddress: m.from,
        toAddress: m.to,
        subject: m.subject,
        body: m.body,
        inReplyTo: m.inReplyTo,
        references: m.references,
        receivedAt: m.receivedAt,
        raw: m,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return null;
    const cust = await this.customer(m.from);
    const open = await core.cases.openFor(cust.id);
    const kase = open[0] ?? (await this.openCase(m, cust, row.id, false));
    if (open[0]) await this.postCustomer(kase, m, cust, row.id, "call");
    return { kase, customer: cust };
  }

  private async openCase(m: InboundMessage, cust: Customer, inboundId: number, withTask = true) {
    const { core } = this;
    // Lead owns every case, calls included: Phone takes the call, Lead wraps the case up after.
    const owner = "lead";
    const title = `${cust.name.split(" ").at(-1)}: ${topic(m.subject || m.body)}`;
    const kase = await core.cases.open({
      title,
      contact: { customerId: cust.id, name: cust.name, email: cust.email, phone: cust.phone },
      ownerAgentId: owner,
      agentIds: [],
      deadlineMs: core.clock.now() + 4 * 60 * 60 * 1000,
    });
    await this.postCustomer(kase, m, cust, inboundId, withTask ? "needs_action" : "call");
    if (!withTask) return kase;
    await core.scheduler.createTask({
      agentId: owner,
      chatId: kase.chatId,
      caseId: kase.id,
      title: `New ${m.channel} from ${cust.name}`,
      requestedBy: { kind: "customer", id: cust.id },
      brief: `New ${m.channel === "email" ? "email" : m.channel} from ${cust.name} (${cust.id}): "${m.body}"`,
    });
    // Lead posts a short briefing in its own chat, like a chief of staff.
    await core.chats.post({
      chatId: "dm-lead",
      author: { kind: "agent", id: "lead" },
      origin: "agent",
      parts: [
        {
          type: "text",
          text: `New ${m.channel} from ${cust.name}: "${clip(m.body, 120)}". I opened ${kase.id} with a 4-hour deadline.`,
        },
      ],
    });
    return kase;
  }

  /** A person answered "which case?": join the chosen case, or open a new one. */
  async resolveWhichCase(needsYouId: string, userId: string, caseId: string | "new") {
    const { core } = this;
    const item = await core.needsYou.get(needsYouId);
    if (!item || item.resolved || item.kind !== "which_case") return null;
    const { inboundId } = item.payload as { inboundId: number };
    const [row] = await core.db
      .select()
      .from(inboundMessages)
      .where(inArray(inboundMessages.id, [inboundId]));
    const m = row!.raw as InboundMessage;
    const cust = await this.customer(m.from);
    let target: Case;
    if (caseId === "new") target = await this.openCase(m, cust, inboundId);
    else {
      target = (await core.cases.get(caseId))!;
      await this.join(target, m, cust, inboundId);
    }
    await core.needsYou.resolve(needsYouId, { by: userId, caseId: target.id });
    return target;
  }
}
