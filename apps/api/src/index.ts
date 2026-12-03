import { join } from "node:path";
import { getVertical, verticals } from "@opsdeck/verticals";
import { createApp } from "./app";
import { openVerticalDb } from "./db/client";
import { seed } from "./db/seed";
import { systemClock } from "./lib/clock";
import { createSystem } from "./system";

const root = join(import.meta.dir, "..");
const env = process.env;
const port = Number(env.PORT ?? 3000);
// Where PGlite and portal screenshots live. Tests point this at a throwaway folder.
const dataDir = env.OPSDECK_DATA_DIR || join(root, "data");

/**
 * One running vertical: its own database (Postgres when DATABASE_URL is set, otherwise PGlite on
 * disk, so the app runs without Docker), outside systems, runner and routes. Switching vertical
 * closes this and starts another in the same process (decision 46).
 */
async function start(verticalId: string) {
  const vertical = getVertical(verticalId);
  const db = await openVerticalDb(vertical.id, { url: env.DATABASE_URL, dataRoot: dataDir });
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

  const app = createApp(sys, { webDist: join(root, "..", "web", "dist"), switchVertical });
  console.log(
    `OpsDeck: ${vertical.name} (${sys.model.mock ? "mock mode: no API key" : `model ${sys.modelName}`}; ${db.kind}; portal ${sys.portal.url})`,
  );
  return {
    app,
    async close() {
      await sys.close();
      await db.close();
    },
  };
}

let currentId = getVertical(env.OPSDECK_VERTICAL ?? "insurance").id;
let current = await start(currentId);
let switching: Promise<void> | null = null;

/** Requests that arrive mid-switch wait for the new vertical instead of reaching a closed one. */
async function switchVertical(id: string) {
  if (!verticals[id]) throw new Error(`Unknown vertical: ${id}`);
  const run = (switching ?? Promise.resolve()).then(async () => {
    await current.close();
    try {
      current = await start(id);
      currentId = id;
    } catch (e) {
      console.error(`Couldn't start ${id}; going back to ${currentId}`, e);
      current = await start(currentId);
      throw e;
    }
  });
  switching = run.finally(() => {
    if (switching === guard) switching = null;
  });
  const guard = switching;
  await run;
}

const server = Bun.serve({
  port,
  idleTimeout: 0,
  fetch: async (req) => {
    if (switching) await switching.catch(() => undefined);
    return current.app.fetch(req);
  },
});
console.log(`OpsDeck on http://localhost:${server.port}`);

const shutdown = async () => {
  server.stop();
  await current.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
