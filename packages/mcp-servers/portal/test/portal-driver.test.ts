import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { connectInProcess, META_IDEMPOTENCY_KEY } from "@opsdeck/mcp-kit";
import { createPortalApp, PortalStore } from "@opsdeck/portal";
import { insurance } from "@opsdeck/verticals";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PortalDriver, portalServer } from "../src";

let store: PortalStore;
let driver: PortalDriver;
let close: () => void = () => {};
const crv = { year: 2024, make: "Honda", model: "CR-V", vin: "7FARS6H59RE000123" };

beforeAll(() => {
  store = new PortalStore(insurance);
  const s = serve({ fetch: createPortalApp(store).fetch, port: 4199 });
  close = () => s.close();
  driver = new PortalDriver("http://localhost:4199", join(tmpdir(), "opsdeck-screens-test"));
});
afterAll(() => close());
afterAll(() => driver.close());

describe("portal driver", () => {
  it("fills, re-verifies and submits once per key; reconcile finds it", async () => {
    const client = await connectInProcess(portalServer(driver));
    const fill = await client.callTool({
      name: "portal_fill_form",
      arguments: { policy_id: "P-1001", vehicle: crv, effective_date: "2026-12-02" },
    });
    expect(fill.structuredContent).toMatchObject({ premium_change: 212 });
    const args = {
      policy_id: "P-1001",
      vehicle: crv,
      effective_date: "2026-12-02",
      expected_premium_change: 212,
    };
    const meta = { [META_IDEMPOTENCY_KEY]: "key-1" };
    const sub = await client.callTool({ name: "portal_submit", arguments: args, _meta: meta });
    expect(sub.structuredContent).toMatchObject({ confirmation: "E-5521" });
    const again = await client.callTool({ name: "portal_submit", arguments: args, _meta: meta });
    expect(again.structuredContent).toMatchObject({ confirmation: "E-5521", replayed: true });
    expect(store.submissions).toHaveLength(1);
    const rec = await client.callTool({
      name: "reconcile_portal_submit",
      arguments: { idempotency_key: "key-1" },
    });
    expect(rec.structuredContent).toMatchObject({ found: true, number: "E-5521" });
  }, 60_000);

  it("submits nothing when the quote changed since approval", async () => {
    const client = await connectInProcess(portalServer(driver));
    store.surcharge = 15;
    const r = await client.callTool({
      name: "portal_submit",
      arguments: {
        policy_id: "P-1003",
        vehicle: crv,
        effective_date: "2026-12-02",
        expected_premium_change: 212,
      },
      _meta: { [META_IDEMPOTENCY_KEY]: "key-2" },
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toEqual({ code: "verify_failed" });
    expect(store.submissions.filter((s) => s.policyId === "P-1003")).toHaveLength(0);
    store.surcharge = 0;
  }, 60_000);
});
