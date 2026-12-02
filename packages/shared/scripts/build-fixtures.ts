/**
 * Builds the contract fixtures from typed builders so hashes are real and every object
 * parses. Run with `bun scripts/build-fixtures.ts`; the contract tests fail if a fixture drifts.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Agent,
  type Approval,
  type ApprovalRevision,
  type Case,
  type Chat,
  type JournalEntry,
  type Message,
  payloadHash,
  type RunEvent,
  type Task,
} from "../src/index";

const dir = join(import.meta.dir, "../fixtures");
const t0 = Date.parse("2026-12-02T14:00:00.000Z");
const at = (min: number) => new Date(t0 + min * 60_000).toISOString();

const agent = (
  a: Partial<Agent> & Pick<Agent, "id" | "role" | "name" | "job" | "avatar" | "color">,
): Agent => ({
  instructions: "",
  tools: [],
  handoffTargets: [],
  capacity: 1,
  model: null,
  pinned: false,
  agui: null,
  ...a,
});

export const agents: Agent[] = [
  agent({
    id: "lead",
    role: "lead",
    name: "Lead",
    job: "Opens cases, plans, hands off and closes",
    avatar: "🧭",
    color: "#4f46e5",
    pinned: true,
    tools: ["update_case", "add_note", "recall_customer", "search_past_cases", "handoff"],
    handoffTargets: ["intake", "portal", "comms", "phone"],
  }),
  agent({
    id: "intake",
    role: "intake",
    name: "Intake",
    job: "Gathers the facts",
    avatar: "🔎",
    color: "#0891b2",
    tools: [
      "search_customers",
      "get_customer",
      "list_open_items",
      "get_thread",
      "search_documents",
      "get_document",
      "recall_customer",
      "remember_customer_fact",
      "handoff",
    ],
    handoffTargets: ["portal", "comms"],
  }),
  agent({
    id: "portal",
    role: "portal",
    name: "Portal",
    job: "Works the carrier portal in its own browser",
    avatar: "🌐",
    color: "#16a34a",
    tools: ["portal_find_record", "portal_open_record", "portal_fill_form", "portal_submit"],
  }),
  agent({
    id: "comms",
    role: "comms",
    name: "Comms",
    job: "Writes to customers by email and text",
    avatar: "✉️",
    color: "#db2777",
    tools: ["draft_email", "send_email", "send_sms", "get_conversation"],
  }),
  agent({
    id: "phone",
    role: "phone",
    name: "Phone",
    job: "Answers and makes calls",
    avatar: "📞",
    color: "#ea580c",
    tools: ["search_customers", "get_customer", "get_document", "handoff"],
    handoffTargets: ["portal", "comms"],
  }),
];

export const chats: Chat[] = [
  {
    id: "dm-lead",
    kind: "direct",
    title: "Lead",
    caseId: null,
    members: [
      { kind: "agent", id: "lead" },
      { kind: "user", id: "u-maya" },
    ],
    createdAt: at(0),
  },
  {
    id: "dm-portal",
    kind: "direct",
    title: "Portal",
    caseId: null,
    members: [
      { kind: "agent", id: "portal" },
      { kind: "user", id: "u-maya" },
    ],
    createdAt: at(0),
  },
  {
    id: "case-C-1",
    kind: "group",
    title: "Smith: add 2024 CR-V",
    caseId: "C-1",
    members: [
      { kind: "agent", id: "lead" },
      { kind: "agent", id: "intake" },
      { kind: "agent", id: "portal" },
      { kind: "agent", id: "comms" },
      { kind: "user", id: "u-maya" },
    ],
    createdAt: at(1),
  },
  {
    id: "case-C-2",
    kind: "group",
    title: "Lee: fender-bender claim",
    caseId: "C-2",
    members: [
      { kind: "agent", id: "phone" },
      { kind: "agent", id: "portal" },
      { kind: "agent", id: "comms" },
      { kind: "user", id: "u-maya" },
    ],
    createdAt: at(4),
  },
];

export const cases: Case[] = [
  {
    id: "C-1",
    title: "Smith: add 2024 CR-V",
    contact: {
      customerId: "CU-1001",
      name: "Jordan Smith",
      email: "jordan.smith@example.com",
      phone: "+15555550101",
    },
    status: "open",
    chatId: "case-C-1",
    ownerAgentId: "lead",
    priority: 1,
    deadline: at(240),
    createdAt: at(1),
    closedAt: null,
  },
  {
    id: "C-2",
    title: "Lee: fender-bender claim",
    contact: { customerId: "CU-1002", name: "Sam Lee", email: "sam.lee@example.com", phone: "+15555550102" },
    status: "open",
    chatId: "case-C-2",
    ownerAgentId: "phone",
    priority: 2,
    deadline: null,
    createdAt: at(4),
    closedAt: null,
  },
];

const task = (
  t: Partial<Task> & Pick<Task, "id" | "title" | "agentId" | "chatId" | "state" | "brief">,
): Task => ({
  caseId: null,
  requestedBy: { kind: "agent", id: "lead" },
  parentId: null,
  dependsOn: [],
  waitReason: null,
  waitingOn: null,
  priority: 0,
  saved: { step: 0 },
  cancelRequested: false,
  outcome: null,
  result: null,
  createdAt: at(2),
  updatedAt: at(2),
  ...t,
});

export const smithEndorsement = {
  policy: "P-1001",
  vehicle: { year: 2024, make: "Honda", model: "CR-V", vin: "7FARS6H59RE000123" },
  effectiveDate: "2026-12-02",
  notes: "OpsDeck ref T-12",
};
export const smithEmailV1 = {
  to: "jordan.smith@example.com",
  subject: "Your 2024 CR-V is on policy P-1001",
  body: "Hi Jordan,\n\nYour 2024 Honda CR-V is now on policy P-1001 (confirmation E-5521). Your premium changes by +$212 a year.\n\nBest,\nThe agency",
};
export const smithEmailV2 = {
  ...smithEmailV1,
  body: "Hi Jordan,\n\nYour 2024 Honda CR-V is now on policy P-1001 (confirmation E-5521). Your premium changes by +$212 a year, starting with your January bill.\n\nBest,\nThe agency",
};

async function main() {
  const h1 = await payloadHash(smithEndorsement);
  const e1 = await payloadHash(smithEmailV1);
  const e2 = await payloadHash(smithEmailV2);

  const tasks: Task[] = [
    task({
      id: "T-12",
      title: "Add 2024 CR-V to P-1001",
      agentId: "portal",
      chatId: "case-C-1",
      caseId: "C-1",
      state: "waiting",
      waitReason: "approval",
      waitingOn: "A-1",
      brief: "Add the 2024 CR-V, VIN 7FARS6H59RE000123, to policy P-1001",
      saved: {
        step: 3,
        record: { system: "portal", id: "P-1001" },
        verify: { premiumChange: 212 },
        pendingToolCallId: "call_submit_1",
      },
      updatedAt: at(6),
    }),
    task({
      id: "T-13",
      title: "Email Smith the confirmation",
      agentId: "comms",
      chatId: "case-C-1",
      caseId: "C-1",
      state: "waiting",
      waitReason: "dependency",
      waitingOn: "T-12",
      dependsOn: ["T-12"],
      brief: "Email Jordan Smith the confirmation number and the premium change",
    }),
    task({
      id: "T-21",
      title: "File Lee's claim",
      agentId: "portal",
      chatId: "case-C-2",
      caseId: "C-2",
      state: "running",
      requestedBy: { kind: "agent", id: "phone" },
      brief: "File a collision claim for Sam Lee, policy P-1002, loss date today",
      saved: { step: 1, record: { system: "portal", id: "P-1002" } },
      createdAt: at(7),
      updatedAt: at(7),
    }),
  ];

  const approvals: Approval[] = [
    {
      id: "A-1",
      taskId: "T-12",
      chatId: "case-C-1",
      toolCallId: "call_submit_1",
      tool: "portal_submit",
      summary: "Submit endorsement on P-1001: add 2024 CR-V, +$212/yr",
      status: "pending",
      latestRevision: 1,
      minApproverRole: "approver",
      verify: { premiumChange: 212 },
      decision: null,
      invalidation: null,
      expiresAt: at(60 * 24 + 6),
      createdAt: at(6),
    },
    {
      id: "A-2",
      taskId: "T-13",
      chatId: "case-C-1",
      toolCallId: "call_email_1",
      tool: "send_email",
      summary: "Email Jordan Smith: CR-V added, confirmation E-5521",
      status: "approved",
      latestRevision: 2,
      minApproverRole: "approver",
      verify: null,
      decision: { by: "u-ana", at: at(12), action: "approve", revision: 2, hash: e2, reason: null },
      invalidation: null,
      expiresAt: at(60 * 24 + 10),
      createdAt: at(10),
    },
  ];

  const revisions: ApprovalRevision[] = [
    {
      approvalId: "A-1",
      revision: 1,
      payload: smithEndorsement,
      hash: h1,
      editedBy: { kind: "agent", id: "portal" },
      note: null,
      createdAt: at(6),
    },
    {
      approvalId: "A-2",
      revision: 1,
      payload: smithEmailV1,
      hash: e1,
      editedBy: { kind: "agent", id: "comms" },
      note: null,
      createdAt: at(10),
    },
    {
      approvalId: "A-2",
      revision: 2,
      payload: smithEmailV2,
      hash: e2,
      editedBy: { kind: "user", id: "u-ana" },
      note: "Mention when the new premium starts",
      createdAt: at(11),
    },
  ];

  const journal: JournalEntry[] = [
    {
      id: 1,
      taskId: "T-12",
      toolCallId: "call_submit_1",
      tool: "portal_submit",
      idempotencyKey: "opsdeck-0b1f2c3d4e5f60718293a4b5c6d7e8f9",
      approvalId: "A-1",
      revision: 1,
      input: smithEndorsement,
      protection: "reconcilable",
      status: "unknown",
      output: null,
      settledBy: null,
      settledNote: null,
      createdAt: at(9),
      updatedAt: at(9),
    },
  ];

  const msg = (
    m: Partial<Message> & Pick<Message, "id" | "chatId" | "author" | "parts" | "createdAt">,
  ): Message => ({
    channel: "chat",
    direction: "internal",
    taskId: null,
    replyTo: null,
    mentions: [],
    folded: false,
    ...m,
  });

  const messages: Message[] = [
    msg({
      id: "m-1",
      chatId: "case-C-1",
      author: { kind: "customer", id: "CU-1001", name: "Jordan Smith" },
      channel: "email",
      direction: "from_customer",
      parts: [
        { type: "text", text: "Bought a 2024 CR-V, please add it to my policy. VIN 7FARS6H59RE000123." },
      ],
      createdAt: at(1),
    }),
    msg({
      id: "m-2",
      chatId: "case-C-1",
      author: { kind: "agent", id: "lead" },
      mentions: ["portal"],
      taskId: "T-12",
      parts: [
        {
          type: "handoff",
          to: "portal",
          taskId: "T-12",
          brief: "Add the 2024 CR-V, VIN 7FARS6H59RE000123, to policy P-1001",
        },
      ],
      createdAt: at(2),
    }),
    msg({
      id: "m-3",
      chatId: "case-C-1",
      author: { kind: "agent", id: "portal" },
      taskId: "T-12",
      parts: [
        { type: "text", text: "Endorsement filled in. The premium goes up $212 a year. Ready to submit?" },
        { type: "approval_card", approvalId: "A-1" },
      ],
      mentions: ["u-ana"],
      createdAt: at(6),
    }),
    msg({
      id: "m-4",
      chatId: "case-C-1",
      author: { kind: "agent", id: "comms" },
      channel: "email",
      direction: "to_customer",
      taskId: "T-13",
      parts: [
        {
          type: "delivery",
          channel: "email",
          to: "jordan.smith@example.com",
          subject: smithEmailV2.subject,
          body: smithEmailV2.body,
          externalId: "<opsdeck-T-13@opsdeck.local>",
        },
      ],
      createdAt: at(13),
    }),
  ];

  let seq = 0;
  const ev = (e: Record<string, unknown>, min: number) => ({ seq: ++seq, at: at(min), ...e }) as RunEvent;
  const events: RunEvent[] = [
    ...chats.map((chat) => ev({ type: "chat.upserted", chat }, 0)),
    ...cases.map((c) => ev({ type: "case.upserted", case: c }, 1)),
    ev({ type: "message.created", message: messages[0] }, 1),
    ev({ type: "agent.status", agentId: "lead", status: "working", taskId: null, label: "Planning" }, 1),
    ev({ type: "message.created", message: messages[1] }, 2),
    ev(
      {
        type: "task.upserted",
        task: { ...tasks[0]!, state: "running", waitReason: null, waitingOn: null, saved: { step: 0 } },
      },
      2,
    ),
    ev({ type: "task.upserted", task: tasks[1] }, 2),
    ev({ type: "agent.status", agentId: "portal", status: "working", taskId: "T-12", label: "Browsing" }, 3),
    ev(
      {
        type: "screen.updated",
        agentId: "portal",
        taskId: "T-12",
        screen: {
          kind: "browser",
          url: "http://localhost:4100/policies/P-1001/endorse",
          screenshot: "/fixtures/portal-endorse.png",
          caption: "Endorsement form, P-1001",
        },
      },
      4,
    ),
    ev(
      {
        type: "approval.upserted",
        approval: approvals[0],
        revisions: revisions.filter((r) => r.approvalId === "A-1"),
      },
      6,
    ),
    ev({ type: "message.created", message: messages[2] }, 6),
    ev({ type: "task.upserted", task: tasks[0] }, 6),
    ev({ type: "agent.status", agentId: "portal", status: "working", taskId: "T-21", label: "Browsing" }, 7),
    ev({ type: "task.upserted", task: tasks[2] }, 7),
    ev(
      {
        type: "needs_you.updated",
        items: [
          {
            kind: "approval",
            id: "ny-A-1",
            approvalId: "A-1",
            chatId: "case-C-1",
            summary: approvals[0]!.summary,
            createdAt: at(6),
          },
        ],
      },
      7,
    ),
    ev(
      {
        type: "approval.upserted",
        approval: approvals[1],
        revisions: revisions.filter((r) => r.approvalId === "A-2"),
      },
      12,
    ),
    ev({ type: "message.created", message: messages[3] }, 13),
  ];

  const write = (name: string, data: unknown) =>
    writeFileSync(join(dir, name), `${JSON.stringify(data, null, 2)}\n`);
  write("agents.insurance.json", agents);
  write("chats.json", chats);
  write("cases.json", cases);
  write("tasks.json", tasks);
  write("approvals.json", { approvals, revisions });
  write("journal.json", journal);
  write("messages.json", messages);
  write("events.insurance-demo.json", events);
  console.log(`wrote fixtures: ${events.length} events`);
}

await main();
