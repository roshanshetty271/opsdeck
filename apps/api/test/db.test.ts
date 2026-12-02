import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DbHandle, openDb, schema } from "../src/db/client";

let h: DbHandle;
beforeAll(async () => {
  h = await openDb();
});
afterAll(() => h.close());

describe("database guards", () => {
  it("migrates and blocks updates to append-only tables", async () => {
    await h.db.insert(schema.auditLog).values({
      actor: { kind: "system" },
      action: "test",
      detail: {},
      prevHash: "0",
      hash: "1",
    });
    const cause = (e: unknown) => String((e as { cause?: Error }).cause?.message ?? e);
    await expect(h.db.update(schema.auditLog).set({ action: "tampered" })).rejects.toSatisfy((e) =>
      /append-only/.test(cause(e)),
    );
    await expect(h.db.delete(schema.auditLog)).rejects.toSatisfy((e) => /append-only/.test(cause(e)));
  });

  it("deduplicates inbound messages on channel and source ID", async () => {
    const row = {
      channel: "email",
      sourceId: "<m1@example.com>",
      fromAddress: "a@b.c",
      body: "hi",
      receivedAt: new Date().toISOString(),
    };
    await h.db.insert(schema.inboundMessages).values(row);
    const again = await h.db.insert(schema.inboundMessages).values(row).onConflictDoNothing().returning();
    expect(again).toHaveLength(0);
  });
});
