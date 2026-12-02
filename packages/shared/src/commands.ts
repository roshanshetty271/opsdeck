import { z } from "zod";
import { TaskId } from "./ids";

/**
 * A message in an agent's own chat is one of four things (PLAN section 3). A cheap routing call
 * decides which and asks when unsure. Change and cancel always name a task; "stop" never guesses.
 */
export const OwnChatCommand = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("status") }),
  z.object({ kind: z.literal("new_work"), brief: z.string() }),
  z.object({ kind: z.literal("change"), taskId: TaskId, change: z.string() }),
  z.object({ kind: z.literal("cancel"), taskId: TaskId }),
  z.object({ kind: z.literal("ask"), question: z.string(), taskIds: z.array(TaskId) }),
]);
export type OwnChatCommand = z.infer<typeof OwnChatCommand>;

/** Resolve "stop": cancel the only active task, or ask which one. Never guess. */
export function resolveStop(activeTaskIds: string[], named?: string): OwnChatCommand {
  if (named && activeTaskIds.includes(named)) return { kind: "cancel", taskId: named };
  if (activeTaskIds.length === 1) return { kind: "cancel", taskId: activeTaskIds[0]! };
  return {
    kind: "ask",
    question:
      activeTaskIds.length === 0 ? "Nothing is running. What should I stop?" : "Which task should I stop?",
    taskIds: activeTaskIds,
  };
}
