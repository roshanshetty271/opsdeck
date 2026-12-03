import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

const migrationsFolder = join(import.meta.dirname, "../../drizzle");

export interface DbHandle {
  db: Db;
  kind: "postgres" | "pglite";
  close(): Promise<void>;
}

/**
 * Postgres when DATABASE_URL is set (Docker Compose, production). Otherwise PGlite: in memory
 * for tests, or on disk at `dataDir` so the app runs without Docker.
 */
export async function openDb(opts: { url?: string; dataDir?: string } = {}): Promise<DbHandle> {
  if (opts.url) {
    const pool = new pg.Pool({ connectionString: opts.url, max: 10 });
    const db = drizzlePg(pool, { schema }) as unknown as Db;
    await migratePg(db as never, { migrationsFolder });
    return { db, kind: "postgres", close: () => pool.end() };
  }
  if (opts.dataDir) mkdirSync(opts.dataDir, { recursive: true });
  const client = new PGlite(opts.dataDir);
  const db = drizzlePglite(client, { schema }) as unknown as Db;
  await migratePglite(db as never, { migrationsFolder });
  return { db, kind: "pglite", close: () => client.close() };
}

/**
 * Each vertical keeps its own data, so switching the demo never mixes a clinic's patients into an
 * agency's cases. Insurance uses the base database (PGlite `data/pglite`, or DATABASE_URL as given);
 * every other vertical gets its own (`data/pglite-<id>`, or a `<db>_<id>` database created on
 * first use).
 */
export async function openVerticalDb(id: string, o: { url?: string; dataRoot: string }) {
  if (!/^[a-z][a-z0-9_]*$/.test(id)) throw new Error(`Bad vertical id: ${id}`);
  const base = id === "insurance";
  if (!o.url) return openDb({ dataDir: join(o.dataRoot, base ? "pglite" : `pglite-${id}`) });
  if (base) return openDb({ url: o.url });
  const url = new URL(o.url);
  const name = `${url.pathname.replace(/^\//, "") || "postgres"}_${id}`;
  const admin = new pg.Client({ connectionString: o.url });
  await admin.connect();
  try {
    const found = await admin.query("select 1 from pg_database where datname = $1", [name]);
    if (!found.rowCount) await admin.query(`create database "${name}"`);
  } finally {
    await admin.end();
  }
  url.pathname = `/${name}`;
  return openDb({ url: url.toString() });
}

export { schema };
