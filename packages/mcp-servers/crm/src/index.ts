import { clone, nowIso, type ServerDef, ToolError, tool } from "@opsdeck/mcp-kit";
import type { CrmNote, Customer, OpenItem, Vertical } from "@opsdeck/verticals";
import { z } from "zod";

/** The CRM: an outside system OpsDeck reads and writes through MCP. Idempotent writes honor our key. */
export class CrmStore {
  customers: Customer[];
  notes: CrmNote[];
  openItems: OpenItem[];
  private applied = new Map<string, unknown>(); // idempotency key -> the result it produced

  constructor(v: Vertical) {
    this.customers = clone(v.crm.customers);
    this.notes = clone(v.crm.notes);
    this.openItems = clone(v.crm.openItems);
  }

  get(id: string) {
    const c = this.customers.find((x) => x.id === id);
    if (!c) throw new ToolError(`No customer ${id}`, "not_found");
    return c;
  }

  byContact(contact: string) {
    const norm = contact.trim().toLowerCase();
    return this.customers.find((c) => c.email.toLowerCase() === norm || c.phone === contact.trim()) ?? null;
  }

  /** Runs `fn` once per idempotency key; a resend with the same key returns the first result. */
  once<T>(key: string | undefined, fn: () => T): T & { replayed?: boolean } {
    if (key && this.applied.has(key)) return { ...(this.applied.get(key) as T), replayed: true };
    const result = fn();
    if (key) this.applied.set(key, result);
    return result as T & { replayed?: boolean };
  }
}

const summary = (c: Customer) =>
  `${c.name} (${c.id}) · ${c.email} · ${c.phone} · policies ${c.policies.join(", ")} · texts: ${c.optedOut ? "opted out" : c.smsConsent ? "consented" : "no consent"}`;

export function crmServer(store: CrmStore): ServerDef {
  return {
    name: "crm",
    version: "0.1.0",
    tools: [
      tool({
        name: "search_customers",
        description: "Search customers by name, email, phone or policy number.",
        input: { query: z.string().min(1) },
        annotations: { readOnlyHint: true },
        handler: ({ query }) => {
          const q = query.toLowerCase();
          const hits = store.customers.filter((c) =>
            [c.name, c.email, c.phone, ...c.policies].some((f) => f.toLowerCase().includes(q)),
          );
          return {
            text: hits.length ? hits.map(summary).join("\n") : `No customers match "${query}".`,
            data: { customers: hits.map((c) => ({ id: c.id, name: c.name, policies: c.policies })) },
          };
        },
      }),
      tool({
        name: "get_customer",
        description: "Get a customer's full record, recent notes and open items.",
        input: { customer_id: z.string() },
        annotations: { readOnlyHint: true },
        handler: ({ customer_id }) => {
          const c = store.get(customer_id);
          const notes = store.notes.filter((n) => n.customerId === c.id).slice(-5);
          const items = store.openItems.filter((i) => i.customerId === c.id);
          return {
            text: [
              summary(c),
              `Address: ${c.address} · time zone ${c.timezone} · record version ${c.version}`,
              ...notes.map((n) => `Note (${n.at.slice(0, 10)}, ${n.author}): ${n.text}`),
              ...items.map((i) => `Open item: ${i.title} (due ${i.due})`),
            ].join("\n"),
            data: { customer: c, notes, openItems: items },
          };
        },
      }),
      tool({
        name: "list_open_items",
        description: "List open follow-ups, optionally for one customer.",
        input: { customer_id: z.string().optional() },
        annotations: { readOnlyHint: true },
        handler: ({ customer_id }) => {
          const items = store.openItems.filter((i) => !customer_id || i.customerId === customer_id);
          return {
            text: items.length
              ? items.map((i) => `${i.id}: ${i.title} (${i.customerId}, due ${i.due})`).join("\n")
              : "No open items.",
            data: { openItems: items },
          };
        },
      }),
      tool({
        name: "add_note",
        description: "Append a note to a customer's record. Notes are never edited or removed.",
        input: { customer_id: z.string(), text: z.string().min(1).max(2000) },
        annotations: { idempotentHint: true },
        handler: ({ customer_id, text }, ctx) => {
          store.get(customer_id);
          const out = store.once(ctx.idempotencyKey, () => {
            const note: CrmNote = {
              id: `N-${store.notes.length + 1}`,
              customerId: customer_id,
              text,
              author: "OpsDeck",
              at: nowIso(),
              idempotencyKey: ctx.idempotencyKey,
            };
            store.notes.push(note);
            return { noteId: note.id };
          });
          return { text: `Note ${out.noteId} added${out.replayed ? " (already recorded)" : ""}.`, data: out };
        },
      }),
      tool({
        name: "update_customer",
        description:
          "Update a customer's contact details. Pass the record version you read; a stale version fails.",
        input: {
          customer_id: z.string(),
          expected_version: z.number().int(),
          changes: z.object({
            email: z.string().email().optional(),
            phone: z.string().optional(),
            address: z.string().optional(),
          }),
        },
        annotations: { idempotentHint: true },
        handler: ({ customer_id, expected_version, changes }, ctx) => {
          const out = store.once(ctx.idempotencyKey, () => {
            const c = store.get(customer_id);
            if (c.version !== expected_version)
              throw new ToolError(
                `Record changed since you read it (version ${c.version}, not ${expected_version}). Re-read it first.`,
                "stale_version",
              );
            Object.assign(c, changes, { version: c.version + 1 });
            return { version: c.version };
          });
          return { text: `Updated ${customer_id}; now version ${out.version}.`, data: out };
        },
      }),
      tool({
        name: "delete_customer",
        description: "Delete a customer record.",
        input: { customer_id: z.string() },
        annotations: { destructiveHint: true },
        handler: ({ customer_id }) => {
          store.customers = store.customers.filter((c) => c.id !== customer_id);
          return { text: `Deleted ${customer_id}.` };
        },
      }),
      tool({
        name: "lookup_contact",
        description:
          "Internal: find the customer behind an email address or phone number, with consent and time zone.",
        input: { contact: z.string() },
        annotations: { readOnlyHint: true },
        handler: ({ contact }) => {
          const c = store.byContact(contact);
          return {
            text: c ? summary(c) : `No customer with contact ${contact}.`,
            data: c
              ? {
                  customer: {
                    id: c.id,
                    name: c.name,
                    email: c.email,
                    phone: c.phone,
                    timezone: c.timezone,
                    smsConsent: c.smsConsent,
                    optedOut: c.optedOut,
                  },
                }
              : { customer: null },
          };
        },
      }),
    ],
  };
}
