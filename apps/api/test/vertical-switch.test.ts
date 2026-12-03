/**
 * The vertical dropdown: everyone can see the list, only an admin can switch, and each vertical
 * keeps its own database so switching never mixes one business's data into another's.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { healthcare, insurance, verticals } from "@opsdeck/verticals";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { openVerticalDb } from "../src/db/client";
import { agents } from "../src/db/schema";
import { seed } from "../src/db/seed";
import { createSystem, type System } from "../src/system";
import { makeTestCore, type TestCore } from "./helpers";

let t: TestCore;
let sys: System;
const switched: string[] = [];

beforeAll(async () => {
  t = await makeTestCore(insurance);
  sys = await createSystem({
    db: t.db,
    clock: t.clock,
    vertical: insurance,
    screensDir: join(tmpdir(), "opsdeck-switch-screens"),
    runner: { heartbeatMs: 60_000 },
  });
}, 30_000);
afterAll(async () => {
  await sys.close();
  await t.close();
});

const app = () => createApp(sys, { switchVertical: async (id) => void switched.push(id) });
const call = (path: string, user: string, body?: unknown) =>
  app().request(`/api${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-opsdeck-user": user },
    body: body ? JSON.stringify(body) : undefined,
  });

describe("the vertical dropdown", () => {
  it("lists every vertical and the current one", async () => {
    const res = await call("/verticals", "u-maya");
    const body = (await res.json()) as { current: string; canSwitch: boolean; verticals: { id: string }[] };
    expect(body.current).toBe("insurance");
    expect(body.canSwitch).toBe(true);
    expect(body.verticals.map((v) => v.id)).toEqual(Object.keys(verticals));
  });

  it("lets only an admin switch, and only to a vertical that exists", async () => {
    expect((await call("/admin/vertical", "u-maya", { id: "healthcare" })).status).toBe(403);
    expect((await call("/admin/vertical", "u-ana", { id: "healthcare" })).status).toBe(403);
    expect((await call("/admin/vertical", "u-devon", { id: "nope" })).status).toBe(400);
    expect(switched).toEqual([]);
    const ok = await call("/admin/vertical", "u-devon", { id: "healthcare" });
    expect(ok.status).toBe(200);
    expect(switched).toEqual(["healthcare"]);
  });

  it("is read-only when the server can't switch (tests, embedded use)", async () => {
    const res = await createApp(sys).request("/api/admin/vertical", {
      method: "POST",
      headers: { "content-type": "application/json", "x-opsdeck-user": "u-devon" },
      body: JSON.stringify({ id: "legal" }),
    });
    expect(res.status).toBe(501);
  });

  it("keeps each vertical's data in its own database", async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), "opsdeck-verticals-"));
    const a = await openVerticalDb("insurance", { dataRoot });
    const b = await openVerticalDb("healthcare", { dataRoot });
    try {
      await seed(a.db, insurance);
      await seed(b.db, healthcare);
      const names = async (db: typeof a.db) => (await db.select().from(agents)).map((x) => x.name).sort();
      expect(await names(a.db)).toEqual(insurance.agents.map((x) => x.name).sort());
      expect(await names(b.db)).toEqual(healthcare.agents.map((x) => x.name).sort());
    } finally {
      await a.close();
      await b.close();
    }
    await expect(openVerticalDb("../etc", { dataRoot })).rejects.toThrow("Bad vertical id");
  }, 30_000);
});
