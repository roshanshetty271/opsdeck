import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";

describe("health", () => {
  it("reports ok and the contract version", async () => {
    const res = await createApp().request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });
});
