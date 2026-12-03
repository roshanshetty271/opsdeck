import { connectInProcess } from "@opsdeck/mcp-kit";
import { describe, expect, it } from "vitest";
import { createWeatherServer, forecastFor } from "../src/index";

describe("weather example server", () => {
  it("gives the same forecast for the same city", () => {
    expect(forecastFor("Springfield", 3)).toEqual(forecastFor(" springfield ", 3));
    expect(forecastFor("Springfield", 5)).toHaveLength(5);
  });

  it("declares one read, one write and one destructive tool", async () => {
    const client = await connectInProcess(createWeatherServer().def);
    const { tools } = await client.listTools();
    const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    expect(hints.get_forecast?.readOnlyHint).toBe(true);
    expect(hints.create_storm_alert?.readOnlyHint).toBe(false);
    expect(hints.delete_storm_alert?.destructiveHint).toBe(true);
  });

  it("replays an alert for a repeated idempotency key", async () => {
    const w = createWeatherServer();
    const client = await connectInProcess(w.def);
    const call = () =>
      client.callTool({
        name: "create_storm_alert",
        arguments: { area: "Lakeside", message: "Hail tonight" },
        _meta: { "opsdeck/idempotencyKey": "key-12345678" },
      });
    await call();
    const again = await call();
    expect((again.structuredContent as { replayed?: boolean }).replayed).toBe(true);
    expect(w.alerts.size).toBe(1);
  });
});
