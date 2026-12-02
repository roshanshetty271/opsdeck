import type { ToolPolicy } from "@opsdeck/shared";
import { z } from "zod";
import type { Db } from "../src/db/client";
import { agents, toolPolicies } from "../src/db/schema";
import type { ToolImpl, ToolRegistry } from "../src/tools/registry";

/** An outside system that records every write and can lose the response after writing. */
export class FakeSystem {
  writes: { tool: string; key: string; input: unknown }[] = [];
  loseResponseFor = new Set<string>(); // tool names whose next response is lost after the write

  applied(key: string) {
    return this.writes.some((w) => w.key === key);
  }
}

const policy = (p: Partial<ToolPolicy> & Pick<ToolPolicy, "tool" | "risk" | "mode">): ToolPolicy => ({
  reviewStatus: "reviewed",
  conditions: [],
  minApproverRole: "approver",
  protection: null,
  ...p,
});

export const fakePolicies: ToolPolicy[] = [
  policy({ tool: "fake_read", risk: "read", mode: "auto" }),
  policy({ tool: "fake_note", risk: "write", mode: "auto", protection: "idempotent" }),
  policy({ tool: "fake_send", risk: "external", mode: "approve", protection: "reconcilable" }),
  policy({ tool: "fake_manual", risk: "external", mode: "approve", protection: "manual" }),
  policy({ tool: "fake_delete", risk: "destructive", mode: "block", protection: "manual" }),
  policy({
    tool: "fake_claim",
    risk: "external",
    mode: "approve",
    protection: "reconcilable",
    conditions: [{ kind: "amount_over", field: "amount", threshold: 599.99, minApproverRole: "admin" }],
  }),
];

export async function installFakeTools(db: Db, registry: ToolRegistry, sys: FakeSystem) {
  const write = (name: string, schema: z.ZodRawShape): ToolImpl => ({
    def: {
      name,
      server: "fake",
      description: name,
      inputSchema: z.toJSONSchema(z.object(schema)) as Record<string, unknown>,
    },
    schema: z.object(schema),
    async call(args, meta) {
      const key = meta.idempotencyKey!;
      if (!sys.applied(key)) sys.writes.push({ tool: name, key, input: args });
      if (sys.loseResponseFor.delete(name)) throw new Error("connection reset after write");
      return { ok: true, text: `${name} done`, data: { ref: `R-${sys.writes.length}` } };
    },
  });
  registry.register({
    def: { name: "fake_read", server: "fake", description: "read", inputSchema: {} },
    schema: z.object({ q: z.string() }),
    call: async (args) => ({ ok: true, text: `read ${(args as { q: string }).q}`, data: {} }),
  });
  registry.register(write("fake_note", { text: z.string() }));
  registry.register(write("fake_send", { to: z.string(), body: z.string() }));
  registry.register(write("fake_manual", { to: z.string() }));
  registry.register(write("fake_delete", { id: z.string() }));
  registry.register(write("fake_claim", { amount: z.number() }));
  for (const name of ["fake_send", "fake_claim"])
    registry.register({
      def: { name: `reconcile_${name}`, server: "fake", description: "reconcile", inputSchema: {} },
      schema: z.object({ idempotency_key: z.string() }),
      call: async (args) => {
        const key = (args as { idempotency_key: string }).idempotency_key;
        return sys.applied(key)
          ? { ok: true, text: "found", data: { found: true, evidence: `write with ${key}` } }
          : { ok: true, text: "not found", data: { found: false, authoritative: true, detail: "none" } };
      },
    });

  for (const p of fakePolicies)
    await db
      .insert(toolPolicies)
      .values({ ...p, server: "fake" })
      .onConflictDoNothing();
  await db
    .insert(agents)
    .values({
      id: "tester",
      role: "outside",
      name: "Tester",
      job: "test",
      avatar: "T",
      color: "#000",
      instructions: "",
      tools: fakePolicies.map((p) => p.tool),
      handoffTargets: ["portal"],
      capacity: 1,
    })
    .onConflictDoNothing();
}
