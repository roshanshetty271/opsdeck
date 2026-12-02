import { z } from "zod";
import { CaseId, ChatId, Timestamp } from "./ids";
import { Channel } from "./messages";

export const CaseStatus = z.enum(["open", "waiting", "closed"]);
export type CaseStatus = z.infer<typeof CaseStatus>;

export const Contact = z.object({
  customerId: z.string(), // the CRM's ID
  name: z.string(),
  email: z.string().email().nullable(),
  phone: z.string().nullable(),
});
export type Contact = z.infer<typeof Contact>;

export const Case = z.object({
  id: CaseId,
  title: z.string(),
  contact: Contact,
  status: CaseStatus,
  chatId: ChatId, // exactly one group chat
  ownerAgentId: z.string(),
  priority: z.number().int(),
  deadline: Timestamp.nullable(),
  createdAt: Timestamp,
  closedAt: Timestamp.nullable(),
});
export type Case = z.infer<typeof Case>;

export const InboundClassification = z.enum(["needs_action", "no_action", "unlinked"]);
export type InboundClassification = z.infer<typeof InboundClassification>;

/** Every received message, unique by (channel, sourceId), so a webhook retry changes nothing. */
export const InboundMessage = z.object({
  channel: Channel.exclude(["chat", "portal"]),
  sourceId: z.string().min(1), // Message-ID, Twilio SID, or the mock transport's ID
  from: z.string(), // email address or phone number
  to: z.string().nullable(), // our reply-to address, which may carry the case tag
  subject: z.string().nullable(),
  body: z.string(),
  inReplyTo: z.string().nullable(),
  references: z.array(z.string()).default([]),
  receivedAt: Timestamp,
});
export type InboundMessage = z.infer<typeof InboundMessage>;

/** How ingestion linked a message (PLAN section 3, "Inbound messages"). */
export const LinkDecision = z.discriminatedUnion("action", [
  z.object({ action: z.literal("duplicate") }),
  z.object({
    action: z.literal("join"),
    caseId: CaseId,
    via: z.enum(["reply_tag", "thread_headers", "only_open_case"]),
  }),
  z.object({ action: z.literal("attach"), caseId: CaseId }), // "thanks": no task, no reopen
  z.object({ action: z.literal("ask"), candidates: z.array(CaseId).min(2), suggested: CaseId }),
  z.object({ action: z.literal("open") }),
]);
export type LinkDecision = z.infer<typeof LinkDecision>;

/** A case-tagged reply-to address: reply+C-7@opsdeck.local */
export const replyAddress = (caseId: string, domain: string) => `reply+${caseId}@${domain}`;
export function caseFromReplyAddress(address: string | null): string | null {
  const m = address?.match(/reply\+(C-\d+)@/i);
  return m ? m[1]!.toUpperCase() : null;
}
