import { insurance } from "@opsdeck/verticals";
import { describe, expect, it } from "vitest";
import { createPortalApp, PortalStore } from "../src";

const form = (o: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(o) });
const crv = {
  veh_year: "2024",
  veh_make: "Honda",
  veh_model: "CR-V",
  veh_vin: "7FARS6H59RE000123",
  eff_date: "2026-12-02",
  notes: "OpsDeck ref k1",
};

describe("carrier portal", () => {
  it("quotes +$212 for a 2024 CR-V and accepts the endorsement", async () => {
    const store = new PortalStore(insurance);
    const app = createPortalApp(store);
    const q = await (await app.request("/policies/P-1001/endorse", form({ ...crv, action: "quote" }))).text();
    expect(q).toContain('data-amount="212"');
    const res = await app.request(
      "/policies/P-1001/endorse",
      form({ ...crv, action: "submit", quote_token: "212" }),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/confirmations/E-5521");
    expect(store.get("P-1001")!.annualPremium).toBe(1692);
    const act = await (await app.request("/activity?q=k1")).text();
    expect(act).toContain("E-5521");
  });

  it("rejects a submit whose quote went stale", async () => {
    const store = new PortalStore(insurance);
    const app = createPortalApp(store);
    store.surcharge = 15;
    const html = await (
      await app.request("/policies/P-1001/endorse", form({ ...crv, action: "submit", quote_token: "212" }))
    ).text();
    expect(html).toContain("Rates have changed");
    expect(store.submissions).toHaveLength(0);
  });

  it("validates the VIN", async () => {
    const app = createPortalApp(new PortalStore(insurance));
    const html = await (
      await app.request("/policies/P-1001/endorse", form({ ...crv, veh_vin: "SHORT", action: "quote" }))
    ).text();
    expect(html).toContain("VIN must be 17 characters");
  });
});
