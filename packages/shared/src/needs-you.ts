import { z } from "zod";
import { Timestamp } from "./ids";

/** Everything waiting on a person collects under "Needs you", pinned at the top of the sidebar. */
export const NeedsYouItem = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("approval"),
    id: z.string(),
    approvalId: z.string(),
    chatId: z.string(),
    summary: z.string(),
    createdAt: Timestamp,
  }),
  z.object({
    kind: z.literal("which_case"), // an inbound message from a customer with several open cases
    id: z.string(),
    inboundId: z.number().int(),
    from: z.string(),
    preview: z.string(),
    candidates: z.array(z.object({ caseId: z.string(), title: z.string() })),
    suggested: z.string(),
    createdAt: Timestamp,
  }),
  z.object({
    kind: z.literal("did_it_go_through"), // a manual write with an unknown outcome
    id: z.string(),
    journalId: z.number().int(),
    taskId: z.string(),
    tool: z.string(),
    summary: z.string(),
    createdAt: Timestamp,
  }),
  z.object({
    kind: z.literal("question"),
    id: z.string(),
    taskId: z.string(),
    chatId: z.string(),
    text: z.string(),
    createdAt: Timestamp,
  }),
]);
export type NeedsYouItem = z.infer<typeof NeedsYouItem>;
