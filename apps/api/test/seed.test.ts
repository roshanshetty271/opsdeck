import { insurance } from "@opsdeck/verticals";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DbHandle, openDb, schema } from "../src/db/client";
import { nextId, seed } from "../src/db/seed";

let h: DbHandle;
beforeAll(async () => {
  h = await openDb();
});
afterAll(() => h.close());

describe("seed", () => {
  it("is idempotent", async () => {
    await seed(h.db, insurance);
    await seed(h.db, insurance);
    expect(await h.db.select().from(schema.agents)).toHaveLength(5);
    expect(await h.db.select().from(schema.chats)).toHaveLength(5);
    expect((await h.db.select().from(schema.toolPolicies)).length).toBe(insurance.policies.length);
  });

  it("hands out stable, increasing display IDs", async () => {
    const a = await nextId(h.db, "T");
    const b = await nextId(h.db, "T");
    expect(a.id).toMatch(/^T-\d+$/);
    expect(b.num).toBe(a.num + 1);
  });
});
