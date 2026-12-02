import { connectInProcess, META_IDEMPOTENCY_KEY } from "@opsdeck/mcp-kit";
import { describe, expect, it } from "vitest";
import { MockSmsTransport, messagingServer, SmsStore } from "../src";

describe("messaging server", () => {
  it("sends once per key on the mock transport and reconciles authoritatively", async () => {
    const store = new SmsStore();
    const client = await connectInProcess(messagingServer(store, new MockSmsTransport(store)));
    const send = () =>
      client.callTool({
        name: "send_sms",
        arguments: { to: "+15555550102", body: "Claim CL-88231 filed" },
        _meta: { [META_IDEMPOTENCY_KEY]: "k-1" },
      });
    await send();
    await send();
    expect(store.messages.filter((m) => m.direction === "out")).toHaveLength(1);
    const miss = await client.callTool({
      name: "reconcile_send_sms",
      arguments: { idempotency_key: "nope" },
    });
    expect(miss.structuredContent).toMatchObject({ found: false, authoritative: true });
  });

  it("deduplicates inbound texts by transport ID", () => {
    const store = new SmsStore();
    store.receive("+15555550102", "hi", "SM1");
    store.receive("+15555550102", "hi", "SM1");
    expect(store.messages).toHaveLength(1);
  });

  it("rejects numbers that aren't E.164", async () => {
    const store = new SmsStore();
    const client = await connectInProcess(messagingServer(store, new MockSmsTransport(store)));
    const r = await client.callTool({
      name: "send_sms",
      arguments: { to: "555-0102", body: "x" },
      _meta: { [META_IDEMPOTENCY_KEY]: "k" },
    });
    expect(r.isError).toBe(true);
  });
});
