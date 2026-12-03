import type { Agent, ToolPolicy, User } from "@opsdeck/shared";

/** Helpers the non-insurance verticals share. Every vertical has the same five roles and IDs. */
export const agent = (a: Omit<Agent, "model" | "agui" | "capacity" | "pinned"> & Partial<Agent>): Agent => ({
  model: null,
  agui: null,
  capacity: 1,
  pinned: false,
  ...a,
});

/** Staff IDs stay the same in every vertical (the role switcher and the API default use them). */
export const staff = (operator: string, approver: string, admin: string): User[] => {
  const initials = (n: string) =>
    n
      .split(" ")
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  return [
    { id: "u-maya", name: operator, role: "operator", avatar: initials(operator) },
    { id: "u-ana", name: approver, role: "approver", avatar: initials(approver) },
    { id: "u-devon", name: admin, role: "admin", avatar: initials(admin) },
  ];
};

const read = (tool: string): ToolPolicy => ({
  tool,
  reviewStatus: "reviewed",
  risk: "read",
  mode: "auto",
  conditions: [],
  minApproverRole: "approver",
  protection: null,
});
const internal = (tool: string): ToolPolicy => ({ ...read(tool), risk: "internal" });

export const LEAD_TOOLS = ["update_case", "add_note", "recall_customer", "search_past_cases"];
export const INTAKE_TOOLS = [
  "search_customers",
  "get_customer",
  "list_open_items",
  "get_thread",
  "search_documents",
  "get_document",
  "list_customer_documents",
  "recall_customer",
  "remember_customer_fact",
];
/** No endorsement form outside insurance: Portal finds, reads and files. */
export const PORTAL_TOOLS = ["portal_find_record", "portal_open_record", "portal_file_claim"];
export const COMMS_TOOLS = ["draft_email", "send_email", "send_sms", "get_conversation"];
export const PHONE_TOOLS = ["search_customers", "get_customer", "get_document"];

/**
 * The same gateway rules as insurance: reads run on their own, every message to a customer and
 * every portal filing waits for a person, texts need consent and respect quiet hours.
 * `filingAdminOver`: filings with an amount above this need an admin, not just an approver.
 */
export function standardPolicies(opts: { filingAdminOver?: number } = {}): ToolPolicy[] {
  return [
    ...[
      "search_customers",
      "get_customer",
      "list_open_items",
      "list_inbox",
      "get_thread",
      "list_messages",
      "get_conversation",
      "search_documents",
      "get_document",
      "list_customer_documents",
      "portal_find_record",
      "portal_open_record",
      "recall_customer",
      "search_past_cases",
    ].map(read),
    ...["draft_email", "remember_customer_fact", "update_case", "handoff"].map(internal),
    {
      tool: "add_note",
      reviewStatus: "reviewed",
      risk: "write",
      mode: "auto",
      conditions: [],
      minApproverRole: "approver",
      protection: "idempotent",
    },
    {
      tool: "update_customer",
      reviewStatus: "reviewed",
      risk: "write",
      mode: "approve",
      conditions: [],
      minApproverRole: "approver",
      protection: "idempotent",
    },
    {
      tool: "delete_customer",
      reviewStatus: "reviewed",
      risk: "destructive",
      mode: "block",
      conditions: [],
      minApproverRole: "admin",
      protection: "manual",
    },
    {
      tool: "send_email",
      reviewStatus: "reviewed",
      risk: "external",
      mode: "approve",
      conditions: [],
      minApproverRole: "approver",
      protection: "reconcilable",
    },
    {
      tool: "send_sms",
      reviewStatus: "reviewed",
      risk: "external",
      mode: "approve",
      conditions: [
        { kind: "consent_required", field: "to" },
        { kind: "opt_out_blocks", field: "to" },
        { kind: "quiet_hours", field: "to", startHour: 21, endHour: 8 },
      ],
      minApproverRole: "approver",
      protection: "reconcilable",
    },
    {
      tool: "portal_file_claim",
      reviewStatus: "reviewed",
      risk: "external",
      mode: "approve",
      conditions:
        opts.filingAdminOver === undefined
          ? []
          : [
              {
                kind: "amount_over",
                field: "estimated_amount",
                threshold: opts.filingAdminOver,
                minApproverRole: "admin",
              },
            ],
      minApproverRole: "approver",
      protection: "reconcilable",
    },
  ];
}
