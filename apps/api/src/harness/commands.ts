import { and, eq, inArray } from "drizzle-orm";
import type { Core } from "../core";
import { agents, tasks } from "../db/schema";
import { clip } from "../lib/text";
import type { Router } from "./router";

/**
 * Staff messages. In an agent's own chat a message is status, new work, a change or a cancel.
 * In a group, an @mention or a reply picks the agent; otherwise Lead takes it, or the routing
 * call picks whoever's job fits.
 */
export class Commands {
  constructor(
    private core: Core,
    private router: Router,
  ) {}

  async post(
    chatId: string,
    user: { id: string; role: string },
    input: { text: string; replyTo?: string; mentions?: string[] },
  ) {
    const { core } = this;
    const chat = await core.chats.get(chatId);
    if (!chat) throw new Error("No such chat");
    const message = await core.chats.post({
      chatId,
      author: { kind: "user", id: user.id },
      origin: "user",
      parts: [{ type: "text", text: input.text }],
      replyTo: input.replyTo ?? null,
      mentions: input.mentions ?? [],
    });
    if (user.role === "viewer") return { message, action: "none" as const };
    const agentIds = chat.members.filter((m) => m.kind === "agent").map((m) => m.id);
    const replied = input.replyTo
      ? (await core.chats.messages(chatId)).find((m) => m.id === input.replyTo)
      : undefined;
    const mentioned = (input.mentions ?? []).filter((m) => agentIds.includes(m));
    const kase = chat.caseId ? await core.cases.get(chat.caseId) : null;

    if (chat.kind === "direct") {
      const agentId = agentIds[0]!;
      const active = await core.db
        .select()
        .from(tasks)
        .where(and(eq(tasks.agentId, agentId), inArray(tasks.state, ["queued", "running", "waiting"])));
      const replyTask = replied?.taskId ?? null;
      const cmd = await this.router.ownChat(
        input.text,
        active.map((t) => ({ id: t.id, title: t.title })),
        replyTask,
      );
      return { message, action: cmd.kind, ...(await this.apply(chatId, agentId, user, cmd, active)) };
    }

    // Group chat: who answers?
    const agentRows = await core.db.select().from(agents).where(inArray(agents.id, agentIds));
    let target = mentioned[0] ?? (replied?.author.kind === "agent" ? replied.author.id : undefined);
    if (!target)
      target = agentIds.includes("lead")
        ? "lead"
        : await this.router.pickAgent(
            input.text,
            agentRows.map((a) => ({ id: a.id, role: a.role, job: a.job })),
          );
    const task = await core.scheduler.createTask({
      agentId: target,
      chatId,
      caseId: kase?.id ?? null,
      title: clip(input.text.replace(/^(@\w+[\s,]*)+/, "") || input.text, 60),
      brief: input.text,
      requestedBy: { kind: "user", id: user.id },
      priority: 1,
    });
    await core.chats.post({
      chatId,
      author: { kind: "agent", id: target },
      origin: "agent",
      taskId: task.id,
      folded: false,
      parts: [{ type: "task_card", taskId: task.id }],
    });
    return { message, action: "new_work" as const, taskId: task.id, agentId: target };
  }

  private async apply(
    chatId: string,
    agentId: string,
    user: { id: string; role: string },
    cmd: Awaited<ReturnType<Router["ownChat"]>>,
    active: (typeof tasks.$inferSelect)[],
  ) {
    const { core } = this;
    const say = (text: string) =>
      core.chats.post({
        chatId,
        author: { kind: "agent", id: agentId },
        origin: "agent",
        parts: [{ type: "text", text }],
      });
    switch (cmd.kind) {
      case "status": {
        // Answered from saved task state: no slot taken, nothing interrupted.
        if (!active.length) {
          await say("Nothing on my plate right now.");
          return {};
        }
        const lines = active.map(
          (t) =>
            `${t.id} ${t.title}: ${t.state === "waiting" ? `waiting for ${t.waitReason === "approval" ? "approval" : t.waitReason}` : t.state}`,
        );
        await core.chats.post({
          chatId,
          author: { kind: "agent", id: agentId },
          origin: "agent",
          parts: [
            { type: "text", text: lines.join("\n") },
            ...active.map((t) => ({ type: "task_card" as const, taskId: t.id })),
          ],
        });
        return {};
      }
      case "new_work": {
        const t = await core.scheduler.createTask({
          agentId,
          chatId,
          title: clip(cmd.brief, 60),
          brief: cmd.brief,
          requestedBy: { kind: "user", id: user.id },
          priority: 5,
        });
        await core.chats.post({
          chatId,
          author: { kind: "agent", id: agentId },
          origin: "agent",
          taskId: t.id,
          parts: [{ type: "task_card", taskId: t.id }],
        });
        return { taskId: t.id };
      }
      case "change": {
        await core.txr.run(async (c) => {
          await c.tx.update(tasks).set({ pendingChange: cmd.change }).where(eq(tasks.id, cmd.taskId));
          await core.approvals.invalidateForTask(c, cmd.taskId, "task_changed", "staff changed the task");
          const cur = await core.scheduler.row(cmd.taskId, c);
          if (cur?.state === "waiting" && cur.waitReason === "approval")
            await core.scheduler.wake(cmd.taskId, c);
        });
        await say(
          `Got it. ${cmd.taskId} will take that change${active.find((t) => t.id === cmd.taskId)?.state === "running" ? " at its next step" : " before it runs again"}.`,
        );
        return { taskId: cmd.taskId };
      }
      case "cancel": {
        const r = await core.scheduler.requestCancel(cmd.taskId, user);
        await say(r.ok ? `Stopping ${cmd.taskId}.` : `I can't stop ${cmd.taskId}: ${r.reason}.`);
        return { taskId: cmd.taskId };
      }
      case "ask": {
        await core.chats.post({
          chatId,
          author: { kind: "agent", id: agentId },
          origin: "agent",
          parts: [
            { type: "text", text: cmd.question },
            ...cmd.taskIds.map((id) => ({ type: "task_card" as const, taskId: id })),
          ],
        });
        return {};
      }
    }
  }
}
