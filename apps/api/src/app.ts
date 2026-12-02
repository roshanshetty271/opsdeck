import { CONTRACT_VERSION } from "@opsdeck/shared";
import { Hono } from "hono";

export function createApp() {
  const app = new Hono();
  app.get("/health", (c) => c.json({ ok: true, contract: CONTRACT_VERSION }));
  return app;
}
