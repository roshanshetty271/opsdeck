import { connectInProcess, META_IDEMPOTENCY_KEY, META_REPLY_TO } from "@opsdeck/mcp-kit";
import { insurance } from "@opsdeck/verticals";
import { describe, expect, it } from "vitest";
import { emailServer, MailStore, MemoryTransport, messageIdFor } from "../src";
import { SmtpTransport } from "../src/smtp";

describe("email server", () => {
  it("sends once per key, with the case reply-to, and reconciles", async () => {
    const transport = new MemoryTransport();
    const client = await connectInProcess(emailServer(new MailStore(insurance), transport));
    const args = { to: "jordan.smith@example.com", subject: "Hi", body: "Done" };
    const meta = { [META_IDEMPOTENCY_KEY]: "k-9", [META_REPLY_TO]: "reply+C-1@opsdeck.local" };
    await client.callTool({ name: "send_email", arguments: args, _meta: meta });
    const again = await client.callTool({ name: "send_email", arguments: args, _meta: meta });
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]!.replyTo).toBe("reply+C-1@opsdeck.local");
    expect(again.structuredContent).toMatchObject({ replayed: true });
    const rec = await client.callTool({
      name: "reconcile_send_email",
      arguments: { idempotency_key: "k-9" },
    });
    expect(rec.structuredContent).toMatchObject({ found: true });
    const miss = await client.callTool({
      name: "reconcile_send_email",
      arguments: { idempotency_key: "k-0" },
    });
    expect(miss.structuredContent).toMatchObject({ found: false, authoritative: true });
  });

  it("threads a reply onto the message it answers", () => {
    const store = new MailStore(insurance);
    const root = store.messages[0]!;
    const reply = store.receive({
      messageId: "<r1@x>",
      from: "jordan.smith@example.com",
      to: "reply+C-1@opsdeck.local",
      subject: "Re",
      body: "thanks",
      inReplyTo: root.messageId,
      references: [],
      at: new Date().toISOString(),
    });
    expect(reply.threadId).toBe(root.threadId);
  });

  it.skipIf(!process.env.MAILPIT_API)("delivers through SMTP to Mailpit and finds it there", async () => {
    const t = new SmtpTransport({ host: "localhost", port: 1025 }, process.env.MAILPIT_API);
    const id = messageIdFor(`test-${Date.now()}`);
    await t.send({
      messageId: id,
      from: "agency@opsdeck.local",
      to: "a@example.com",
      subject: "Mailpit check",
      text: "hi",
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(await t.findSent(id)).toBe(true);
    expect(await t.findSent("<nope@opsdeck.local>")).toBe(false);
  });
});
