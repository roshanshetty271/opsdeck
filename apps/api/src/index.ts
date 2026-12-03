import { join } from "node:path";
import { getVertical } from "@opsdeck/verticals";
import { createApp } from "./app";
import { openDb } from "./db/client";
import { seed } from "./db/seed";
import { systemClock } from "./lib/clock";
import { createSystem } from "./system";

const root = join(import.meta.dir, "..");
const env = process.env;
const port = Number(env.PORT ?? 3000);
// Where PGlite and portal screenshots live. Tests point this at a throwaway folder.
const dataDir = env.OPSDECK_DATA_DIR || join(root, "data");

// Postgres when DATABASE_URL is set; otherwise PGlite on disk, so the app runs without Docker.
const db = await openDb(env.DATABASE_URL ? { url: env.DATABASE_URL } : { dataDir: join(dataDir, "pglite") });
const vertical = getVertical(env.OPSDECK_VERTICAL ?? "insurance");
await seed(db.db, vertical);

const sys = await createSystem({
  db: db.db,
  clock: systemClock,
  vertical,
  screensDir: join(dataDir, "screens"),
  portalPort: Number(env.PORTAL_PORT ?? 4100),
  smtp: env.SMTP_HOST
    ? { host: env.SMTP_HOST, port: Number(env.SMTP_PORT ?? 1025), mailpitApi: env.MAILPIT_API }
    : undefined,
  llm: {
    apiKey: env.OPSDECK_LLM_API_KEY || undefined,
    baseUrl: env.OPSDECK_LLM_BASE_URL || undefined,
    model: env.OPSDECK_LLM_MODEL || undefined,
    fallbackModel: env.OPSDECK_LLM_FALLBACK_MODEL || undefined,
    priceInput: env.OPSDECK_LLM_PRICE_INPUT ? Number(env.OPSDECK_LLM_PRICE_INPUT) : undefined,
    priceOutput: env.OPSDECK_LLM_PRICE_OUTPUT ? Number(env.OPSDECK_LLM_PRICE_OUTPUT) : undefined,
  },
});

// Recovery: in a single-process deployment every lease left behind belongs to a dead worker.
const recovered = await sys.core.scheduler.releaseAllLeases();
if (recovered.length)
  console.log(`Recovered ${recovered.length} task(s) from the last run: ${recovered.join(", ")}`);
sys.runner.start();

const app = createApp(sys, { webDist: join(root, "..", "web", "dist") });
const server = Bun.serve({ port, fetch: app.fetch, idleTimeout: 0 });
console.log(
  `OpsDeck on http://localhost:${server.port} (${sys.model.mock ? "mock mode: no API key" : `model ${sys.modelName}`}; ${db.kind}; portal ${sys.portal.url})`,
);

const shutdown = async () => {
  server.stop();
  await sys.close();
  await db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
