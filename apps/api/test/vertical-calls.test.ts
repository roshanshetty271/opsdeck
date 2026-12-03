/**
 * Calls work the same in every vertical: Phone looks the caller up, answers at once, hands the
 * filing and the text to teammates without putting the caller on hold for an approval, and Lead
 * notes the call and closes the case once the follow-up is done.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accounting, healthcare, legal, type Vertical } from "@opsdeck/verticals";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { approvals, messages, tasks } from "../src/db/schema";
import { createSystem } from "../src/system";
import { makeTestCore } from "./helpers";

const scenario: Record<string, { said: string; record: string; prefix: string }> = {
  healthcare: {
    said: "Dr. Grant ordered an MRI of my left knee and the office said it needs approval from my plan.",
    record: "MBR-2001",
    prefix: "PA-",
  },
  legal: {
    said: "My knee surgery is on December 15, the same day as my hearing, so I need to reschedule the hearing.",
    record: "CV-3001",
    prefix: "EF-",
  },
  accounting: {
    said: "I got a notice saying I owe a $340 late-filing penalty, but you filed my return on time.",
    record: "TX-4001",
    prefix: "AB-",
  },
};

describe.each([healthcare, legal, accounting])("$name call", (v: Vertical) => {
  it("takes the request by phone, files it after approval, texts the number and closes the case", async () => {
    const t = await makeTestCore(v);
    const sys = await createSystem({
      db: t.db,
      clock: t.clock,
      vertical: v,
      screensDir: join(tmpdir(), `opsdeck-${v.id}-call-screens`),
      runner: { heartbeatMs: 60_000 },
    });
    try {
      const app = createApp(sys);
      const post = async (path: string, body: unknown) => {
        const r = await app.request(`/api${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-opsdeck-user": "u-maya" },
          body: JSON.stringify(body),
        });
        return (await r.json()) as Record<string, unknown>;
      };
      const spoken = async (chatId: string) =>
        (await t.db.select().from(messages).where(eq(messages.chatId, chatId)))
          .flatMap((m) => m.parts as { type: string; channel?: string; body?: string }[])
          .filter((p) => p.type === "delivery" && p.channel === "call")
          .map((p) => p.body!);
      const approve = async (taskId: string) => {
        const [a] = await t.db
          .select()
          .from(approvals)
          .where(and(eq(approvals.taskId, taskId), eq(approvals.status, "pending")));
        expect(a, `a pending approval on ${taskId}`).toBeTruthy();
        const last = (await sys.core.approvals.revisions(a!.id)).at(-1)!;
        expect(
          (
            await sys.core.approvals.decide(a!.id, "u-ana", {
              action: "approve",
              revision: last.revision,
              hash: last.hash,
            })
          ).ok,
        ).toBe(true);
      };
      const { runner, core, stores } = sys;
      const want = scenario[v.id]!;
      const caller = v.crm.customers.find((c) => c.policies.includes(want.record))!;

      const start = await post("/demo/customer/call", { from: caller.phone });
      expect(start.busy).toBe(false);
      const { callId, chatId, caseId, taskId } = start as Record<string, string>;
      await runner.drain();
      expect((await spoken(chatId!)).at(-1)).toContain(`Hi ${caller.name.split(" ")[0]}`);
      expect((await spoken(chatId!)).at(-1)).toContain(want.record);

      await post(`/calls/${callId}/say`, { text: want.said });
      await runner.drain();
      expect((await spoken(chatId!)).at(-1)).toMatch(/you'll get a text/);
      const kids = await t.db.select().from(tasks).where(eq(tasks.parentId, taskId!));
      const portal = kids.find((k) => k.agentId === "portal")!;
      const comms = kids.find((k) => k.agentId === "comms")!;
      expect(portal.brief).toContain(want.record);
      expect(comms.dependsOn).toEqual([portal.id]);

      await post(`/calls/${callId}/say`, { text: "No, that's all. Thanks!" });
      await runner.drain();
      expect((await spoken(chatId!)).at(-1)).toMatch(/goodbye/i);
      await post(`/calls/${callId}/hangup`, {});
      await runner.drain();

      await approve(portal.id);
      await runner.drain();
      await approve(comms.id);
      await runner.drain();

      const filed = stores.portal.submissions;
      expect(filed).toHaveLength(1);
      expect(filed[0]!.number.startsWith(want.prefix)).toBe(true);
      expect(stores.sms.conversation(caller.phone).some((m) => m.body.includes(filed[0]!.number))).toBe(true);
      expect((await core.scheduler.get(taskId!))?.state).toBe("done");
      expect(stores.crm.notes.some((n) => n.customerId === caller.id && /Phone call/.test(n.text))).toBe(
        true,
      );
      expect((await core.cases.get(caseId!))?.status).toBe("closed");
    } finally {
      await sys.close();
      await t.close();
    }
  }, 90_000);
});
