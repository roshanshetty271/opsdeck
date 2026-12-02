import { connectInProcess, META_IDEMPOTENCY_KEY } from "@opsdeck/mcp-kit";
import { insurance } from "@opsdeck/verticals";
import { describe, expect, it } from "vitest";
import { CrmStore, crmServer } from "../src";

const setup = async () => {
  const store = new CrmStore(insurance);
  return { store, client: await connectInProcess(crmServer(store)) };
};
const call = (
  client: Awaited<ReturnType<typeof setup>>["client"],
  name: string,
  args: object,
  key?: string,
) =>
  client.callTool({
    name,
    arguments: args as Record<string, unknown>,
    _meta: key ? { [META_IDEMPOTENCY_KEY]: key } : undefined,
  });

describe("crm server", () => {
  it("finds customers by name or policy", async () => {
    const { client } = await setup();
    const r = await call(client, "search_customers", { query: "P-1001" });
    expect((r.structuredContent as { customers: { id: string }[] }).customers[0]!.id).toBe("CU-1001");
  });

  it("add_note is idempotent on our key", async () => {
    const { client, store } = await setup();
    const before = store.notes.length;
    await call(client, "add_note", { customer_id: "CU-1001", text: "CR-V added" }, "k-1");
    const again = await call(client, "add_note", { customer_id: "CU-1001", text: "CR-V added" }, "k-1");
    expect(store.notes.length).toBe(before + 1);
    expect(again.structuredContent).toMatchObject({ replayed: true });
  });

  it("update_customer rejects a stale version", async () => {
    const { client } = await setup();
    const ok = await call(
      client,
      "update_customer",
      { customer_id: "CU-1002", expected_version: 1, changes: { address: "1 New St" } },
      "u-1",
    );
    expect(ok.isError).toBeFalsy();
    const stale = await call(
      client,
      "update_customer",
      { customer_id: "CU-1002", expected_version: 1, changes: { address: "2 Other St" } },
      "u-2",
    );
    expect(stale.isError).toBe(true);
    expect(stale.structuredContent).toEqual({ code: "stale_version" });
  });

  it("looks up consent and time zone by phone", async () => {
    const { client } = await setup();
    const r = await call(client, "lookup_contact", { contact: "+15555550105" });
    expect(r.structuredContent).toMatchObject({
      customer: { optedOut: true, timezone: "America/Los_Angeles" },
    });
  });
});
