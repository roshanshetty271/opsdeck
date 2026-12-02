import { z } from "zod";
import { AgentId, CaseId, ChatId, Timestamp } from "./ids";

export const ChatKind = z.enum(["direct", "group"]);
export type ChatKind = z.infer<typeof ChatKind>;

/** Members are staff and agents only. The customer is a contact on the case, never a member. */
export const ChatMember = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent"), id: AgentId }),
  z.object({ kind: z.literal("user"), id: z.string() }),
]);
export type ChatMember = z.infer<typeof ChatMember>;

export const GROUP_MIN_AGENTS = 2;
export const GROUP_MAX_AGENTS = 6;

export const Chat = z
  .object({
    id: ChatId,
    kind: ChatKind,
    title: z.string(),
    caseId: CaseId.nullable(),
    members: z.array(ChatMember),
    createdAt: Timestamp,
  })
  .superRefine((chat, ctx) => {
    const agents = chat.members.filter((m) => m.kind === "agent").length;
    if (chat.kind === "direct" && agents !== 1)
      ctx.addIssue({ code: "custom", message: "a direct chat has exactly one agent" });
    if (chat.kind === "group" && (agents < GROUP_MIN_AGENTS || agents > GROUP_MAX_AGENTS))
      ctx.addIssue({
        code: "custom",
        message: `a group chat has ${GROUP_MIN_AGENTS} to ${GROUP_MAX_AGENTS} agents`,
      });
  });
export type Chat = z.infer<typeof Chat>;

export const NewGroupChat = z.object({
  title: z.string().min(1).max(80),
  agentIds: z.array(AgentId).min(GROUP_MIN_AGENTS).max(GROUP_MAX_AGENTS),
  userIds: z.array(z.string()).default([]),
});
export type NewGroupChat = z.infer<typeof NewGroupChat>;
