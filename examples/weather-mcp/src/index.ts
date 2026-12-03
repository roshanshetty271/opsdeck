/**
 * A tiny MCP server for trying "Add a server by URL" on the Connected tools page. The data is
 * made up and deterministic: no network calls, no keys. It has one tool of each kind, so the
 * review shows a read, a write and a destructive tool.
 */
import { mcpHttpApp, type ServerDef, ToolError, tool } from "@opsdeck/mcp-kit";
import { z } from "zod";

const CONDITIONS = ["clear", "light rain", "heavy rain", "hail", "high winds", "snow"] as const;

/** The same city always gets the same forecast, so demos and tests are repeatable. */
export function forecastFor(city: string, days: number) {
  let h = 0;
  for (const ch of city.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return Array.from({ length: days }, (_, i) => {
    const n = (h >>> (i % 16)) + i * 7;
    return {
      day: i + 1,
      conditions: CONDITIONS[n % CONDITIONS.length]!,
      highF: 40 + (n % 45),
      windMph: 3 + (n % 40),
    };
  });
}

export function createWeatherServer() {
  const alerts = new Map<string, { id: string; area: string; message: string }>();
  let next = 1;

  const def: ServerDef = {
    name: "weather",
    version: "0.1.0",
    tools: [
      tool({
        name: "get_forecast",
        description: "Get the forecast for a city, a day per entry (made-up data).",
        input: { city: z.string().min(1), days: z.number().int().min(1).max(7).default(3) },
        annotations: { readOnlyHint: true },
        handler: ({ city, days }) => {
          const forecast = forecastFor(city, days);
          return {
            text: forecast
              .map((f) => `Day ${f.day}: ${f.conditions}, high ${f.highF}°F, wind ${f.windMph} mph`)
              .join("\n"),
            data: { city, forecast },
          };
        },
      }),
      tool({
        name: "create_storm_alert",
        description: "Post a storm alert for an area, so staff can warn customers there.",
        input: { area: z.string().min(1), message: z.string().min(1).max(500) },
        annotations: { readOnlyHint: false, idempotentHint: true },
        handler: ({ area, message }, ctx) => {
          // Honor OpsDeck's idempotency key: a retried call returns the alert it already made.
          const id = ctx.idempotencyKey ? `AL-${ctx.idempotencyKey.slice(0, 8)}` : `AL-${next++}`;
          const existing = alerts.get(id);
          if (existing) return { text: `Alert ${id} already posted`, data: { ...existing, replayed: true } };
          const alert = { id, area, message };
          alerts.set(id, alert);
          return { text: `Posted alert ${id} for ${area}`, data: alert };
        },
      }),
      tool({
        name: "delete_storm_alert",
        description: "Delete a storm alert.",
        input: { id: z.string() },
        annotations: { destructiveHint: true },
        handler: ({ id }) => {
          if (!alerts.delete(id)) throw new ToolError(`No alert ${id}`, "not_found");
          return { text: `Deleted ${id}`, data: { id } };
        },
      }),
    ],
  };
  return { def, alerts, app: mcpHttpApp(def) };
}
