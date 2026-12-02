import { nowIso, type ServerDef, ToolError, tool } from "@opsdeck/mcp-kit";
import { z } from "zod";

export interface TextMessage {
  id: string; // our ID for outbound (from the idempotency key), the transport's for inbound
  direction: "in" | "out";
  phone: string; // the customer's number
  body: string;
  at: string;
  idempotencyKey?: string;
}

/** Where texts really go: `mock` (the customer's phone drawer in the demo) or `twilio`. */
export interface SmsTransport {
  readonly name: "mock" | "twilio";
  send(to: string, body: string, key: string): Promise<{ id: string }>;
  /** Evidence a text was sent. null means this transport can't tell (not authoritative). */
  findSent(key: string): Promise<{ id: string } | false | null>;
}

export class SmsStore {
  messages: TextMessage[] = [];
  private seq = 0;
  nextId(prefix: string) {
    this.seq += 1;
    return `${prefix}${String(this.seq).padStart(4, "0")}`;
  }
  conversation(phone: string) {
    return this.messages.filter((m) => m.phone === phone);
  }
  receive(phone: string, body: string, id = this.nextId("IN")): TextMessage {
    const existing = this.messages.find((m) => m.id === id);
    if (existing) return existing;
    const m: TextMessage = { id, direction: "in", phone, body, at: nowIso() };
    this.messages.push(m);
    return m;
  }
}

/** The demo transport: texts land in the store, which the customer's phone drawer reads. Authoritative. */
export class MockSmsTransport implements SmsTransport {
  readonly name = "mock" as const;
  constructor(private store: SmsStore) {}
  async send(to: string, body: string, key: string) {
    const id = `SM-${key.slice(-10)}`;
    this.store.messages.push({ id, direction: "out", phone: to, body, at: nowIso(), idempotencyKey: key });
    return { id };
  }
  async findSent(key: string) {
    const m = this.store.messages.find((x) => x.idempotencyKey === key && x.direction === "out");
    return m ? { id: m.id } : false;
  }
}

/** Real texts. Twilio has no idempotency key for messages, so an unknown outcome needs a person. */
export class TwilioSmsTransport implements SmsTransport {
  readonly name = "twilio" as const;
  constructor(
    private cfg: { accountSid: string; authToken: string; from: string },
    private store: SmsStore,
  ) {}
  async send(to: string, body: string, key: string) {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${this.cfg.accountSid}/Messages.json`,
      {
        method: "POST",
        headers: {
          authorization: `Basic ${btoa(`${this.cfg.accountSid}:${this.cfg.authToken}`)}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ To: to, From: this.cfg.from, Body: body }),
      },
    );
    if (!res.ok) throw new ToolError(`Twilio refused the text (${res.status})`, "provider_error");
    const { sid } = (await res.json()) as { sid: string };
    this.store.messages.push({
      id: sid,
      direction: "out",
      phone: to,
      body,
      at: nowIso(),
      idempotencyKey: key,
    });
    return { id: sid };
  }
  async findSent(key: string) {
    const m = this.store.messages.find((x) => x.idempotencyKey === key);
    return m ? { id: m.id } : null;
  }
}

export function messagingServer(store: SmsStore, transport: SmsTransport): ServerDef {
  return {
    name: "messaging",
    version: "0.1.0",
    tools: [
      tool({
        name: "list_messages",
        description: "List recent texts across all customers.",
        input: { limit: z.number().int().min(1).max(50).default(10) },
        annotations: { readOnlyHint: true },
        handler: ({ limit }) => {
          const ms = store.messages.slice(-limit).reverse();
          return {
            text:
              ms.map((m) => `${m.direction === "in" ? "←" : "→"} ${m.phone}: ${m.body}`).join("\n") ||
              "No texts.",
            data: { messages: ms },
          };
        },
      }),
      tool({
        name: "get_conversation",
        description: "Get the text conversation with one phone number.",
        input: { phone: z.string() },
        annotations: { readOnlyHint: true },
        handler: ({ phone }) => {
          const ms = store.conversation(phone);
          return {
            text:
              ms.map((m) => `${m.direction === "in" ? "Customer" : "Us"}: ${m.body}`).join("\n") ||
              "No texts with this number.",
            data: { messages: ms },
          };
        },
      }),
      tool({
        name: "send_sms",
        description: "Send a text message to a customer's phone.",
        input: {
          to: z.string().regex(/^\+\d{8,15}$/, "use E.164, e.g. +15555550101"),
          body: z.string().min(1).max(640),
        },
        handler: async ({ to, body }, ctx) => {
          if (!ctx.idempotencyKey) throw new ToolError("send_sms needs an idempotency key", "no_key");
          const prior = await transport.findSent(ctx.idempotencyKey);
          if (prior) return { text: `Already sent (${prior.id}).`, data: { id: prior.id, replayed: true } };
          const { id } = await transport.send(to, body, ctx.idempotencyKey);
          return { text: `Text sent to ${to} (${id}).`, data: { id, to } };
        },
      }),
      tool({
        name: "reconcile_send_sms",
        description: "Internal: check whether a text with this idempotency key was sent.",
        input: { idempotency_key: z.string() },
        annotations: { readOnlyHint: true },
        handler: async ({ idempotency_key }) => {
          const found = await transport.findSent(idempotency_key);
          if (found)
            return {
              text: `Found ${found.id}.`,
              data: { found: true, evidence: `${transport.name} message ${found.id}` },
            };
          return {
            text: "Not found.",
            data: { found: false, authoritative: found === false, detail: `${transport.name} log` },
          };
        },
      }),
    ],
  };
}
