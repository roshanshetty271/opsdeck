/**
 * Every vertical's headline scenario plays end to end in mock mode, through the same routes,
 * ingest, gateway and approvals as insurance: the customer's email opens a case, Intake finds
 * their record, Portal's filing and Comms' text each wait for a person, and Lead closes the case
 * with a note. Facts come from the customer and the records, never from another customer.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accounting, healthcare, legal, type Vertical } from "@opsdeck/verticals";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { approvals, tasks } from "../src/db/schema";
import { createSystem } from "../src/system";
import { makeTestCore } from "./helpers";

async function start(v: Vertical) {
  const t = await makeTestCore(v);
  const sys = await createSystem({
    db: t.db,
    clock: t.clock,
    vertical: v,
    screensDir: join(tmpdir(), `opsdeck-${v.id}-screens`),
    runner: { heartbeatMs: 60_000 },
  });
  const app = createApp(sys);
  const post = (path: string, body: unknown = {}, user = "u-maya") =>
    app.request(`/api${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-opsdeck-user": user },
      body: JSON.stringify(body),
    });
  const pending = async () =>
    t.db.select().from(approvals).where(eq(approvals.status, "pending")).orderBy(approvals.createdAt);
  const decide = async (id: string, action: "approve" | "reject") => {
    if (action === "reject")
      return sys.core.approvals.decide(id, "u-devon", { action: "reject", reason: "Not this one" });
    const last = (await sys.core.approvals.revisions(id)).at(-1)!;
    return sys.core.approvals.decide(id, "u-devon", {
      action: "approve",
      revision: last.revision,
      hash: last.hash,
    });
  };
  return {
    t,
    sys,
    post,
    pending,
    decide,
    close: async () => {
      await sys.close();
      await t.close();
    },
  };
}

const expected = {
  healthcare: { prefix: "PA-", words: "MRI of my left knee", amount: undefined },
  legal: { prefix: "EF-", words: "knee surgery is scheduled for December 15", amount: undefined },
  accounting: { prefix: "AB-", words: "late-filing penalty", amount: 340 },
} as const;

describe.each([healthcare, legal, accounting])("$name headline scenario", (v) => {
  it("plays from the customer's email to a closed case, with a person approving each outside step", async () => {
    const s = await start(v);
    try {
      const { sys, t } = s;
      const want = expected[v.id as keyof typeof expected];
      const inbound = v.inbox[0]!;
      const customer = v.crm.customers.find((c) => c.email === inbound.from)!;
      const record = customer.policies[0]!;

      const res = await s.post("/demo/start");
      expect(res.status).toBe(200);
      const { caseId } = (await res.json()) as { caseId: string };
      await sys.runner.drain();

      // 1. The portal filing waits for a person, on this customer's own record, in their words.
      let open = await s.pending();
      expect(open.map((a) => a.tool)).toEqual(["portal_file_claim"]);
      const [rev] = await sys.core.approvals.revisions(open[0]!.id);
      expect(rev!.payload.policy_id).toBe(record);
      expect(String(rev!.payload.description)).toContain(want.words);
      if (want.amount === undefined) expect(rev!.payload).not.toHaveProperty("estimated_amount");
      else expect(rev!.payload.estimated_amount).toBe(want.amount);
      expect(open[0]!.summary.toLowerCase()).toContain(v.portal.theme!.filing.type.toLowerCase());
      expect((await s.decide(open[0]!.id, "approve")).ok).toBe(true);
      await sys.runner.drain();

      const filed = sys.stores.portal.submissions;
      expect(filed).toHaveLength(1);
      expect(filed[0]!.number.startsWith(want.prefix)).toBe(true);
      expect(filed[0]!.policyId).toBe(record);

      // 2. The text to the customer waits for a person and carries the portal's number.
      open = await s.pending();
      expect(open.map((a) => a.tool)).toEqual(["send_sms"]);
      const [sms] = await sys.core.approvals.revisions(open[0]!.id);
      expect(sms!.payload.to).toBe(customer.phone);
      expect(String(sms!.payload.body)).toContain(filed[0]!.number);
      expect((await s.decide(open[0]!.id, "approve")).ok).toBe(true);
      await sys.runner.drain();

      const texts = sys.stores.sms.conversation(customer.phone);
      expect(texts.some((m) => m.body.includes(filed[0]!.number))).toBe(true);

      // 3. Lead writes a note on this customer's record and closes the case.
      expect(sys.stores.crm.notes.some((n) => n.customerId === customer.id && n.author === "OpsDeck")).toBe(
        true,
      );
      expect((await sys.core.cases.get(caseId))?.status).toBe("closed");
      const failed = await t.db
        .select()
        .from(tasks)
        .where(and(eq(tasks.caseId, caseId), eq(tasks.state, "failed")));
      expect(failed).toHaveLength(0);
    } finally {
      await s.close();
    }
  }, 90_000);
});

describe("a rejected filing stops the plan in any vertical", () => {
  it("sends the patient nothing and leaves the case open", async () => {
    const s = await start(healthcare);
    try {
      const { sys } = s;
      const res = await s.post("/demo/start");
      const { caseId } = (await res.json()) as { caseId: string };
      await sys.runner.drain();
      const [a] = await s.pending();
      expect(a!.tool).toBe("portal_file_claim");
      expect((await s.decide(a!.id, "reject")).ok).toBe(true);
      await sys.runner.drain();

      expect(sys.stores.portal.submissions).toHaveLength(0);
      expect(await s.pending()).toHaveLength(0);
      expect(sys.stores.sms.conversation("+15555550201").filter((m) => m.direction === "out")).toHaveLength(
        0,
      );
      expect((await sys.core.cases.get(caseId))?.status).toBe("open");
    } finally {
      await s.close();
    }
  }, 90_000);
});
