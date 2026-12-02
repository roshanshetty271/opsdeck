# OpsDeck: build plan (v0.1)

**The point:** staff at an insurance agency, a clinic, a law firm or an accounting firm spend the day switching between tools: the CRM, email, the phone, a texting app, a portal with no API, a document drive, and a chat app to ask a supervisor. OpsDeck replaces the juggling with a team of AI agents in one messaging-style workspace, like OpenBot or Grok Bot. Each agent does a different job (reading what comes in, working the portal, answering the phone, writing to customers) and has its own chat, group chats bring several agents together, and staff approve the steps that matter. Nobody opens another app.

**Who it's for:** founders and companies building AI for these businesses. Whatever they've built (a voice agent, an email agent, a portal bot, a document reader), OpsDeck shows it can reach their clients as one workspace instead of one more tool to log into, and their own agents can join the team. It's open source (MIT) and runs locally with one command.

Underneath, OpsDeck is an **agent harness** with a product on top. The model only proposes actions. OpsDeck checks each one, decides whether it is allowed, runs it or waits for approval, records it, and returns the result to the model.

The reasons behind each choice, and the alternatives we turned down, are in [docs/decisions.md](docs/decisions.md).

---

## 0. The product: an AI team on one screen

**What it looks like:** a messaging app for working with AI agents, like OpenBot or Grok Bot. Every agent has its own chat: click it in the sidebar and its chat opens. Group chats bring several agents and staff together on one piece of work. What's different is the work: OpsDeck's agents do a business's day-to-day operations, inside that business's own systems, and staff approve the steps that matter.

**Seven tools, five agents.** Each tool staff juggle today becomes one agent's job:

| What staff open today | Who does that work in OpsDeck |
|---|---|
| A spreadsheet or to-do list of open items | **Lead** opens a case for each new request, plans it, hands out the work and briefs staff in its own chat |
| The CRM, Outlook and the shared drive, to work out what's going on | **Intake** reads the email or text, finds the customer and policy, and pulls the documents |
| A portal with no API (a carrier's, a payer's, a court's) | **Portal** does the data entry in its own browser while staff watch its screen |
| Outlook and a texting app, to reply | **Comms** drafts the email or text and sends it once approved |
| The phone | **Phone** answers and makes calls, and the transcript lands in the chat |
| Slack or Teams, to ask a supervisor | Staff @mention a teammate in the chat, where the approval cards already are |

**The screen:**

```text
+----------------------------+----------------------------------------+
| [+]  [Search]              | Smith: add 2024 CR-V                   |
|                            | Lead, Intake, Portal, Comms + you      |
+----------------------------+----------------------------------------+
| (Lead)  LEAD               | [email] Smith: "Bought a 2024 CR-V,    |
|   Opened case "Smith CR-V" |   please add it to my policy"          |
|                            | Lead: @Intake look it up, then         |
| NEEDS YOU (1)              |   @Portal add the car                  |
|                            | Intake: policy P-1001, dec page found  |
| Smith: add 2024 CR-V       | Portal: endorsement filled, +$14.20/mo |
|   Portal: needs approval   | --------------- NEW ---------------    |
| Portal            working  | [Approve rev 1] submit endorsement     |
|   Working: Lee's claim     |   T-12 waiting; Portal moved on        |
| Phone                idle  | Comms: I'll draft the email once the   |
|   Lee: call ended          |   portal confirms (T-13 waits on T-12) |
| Intake               idle  |                                        |
|   Done: 3 emails sorted    |                                        |
| Comms             waiting  |                                        |
|   Waiting on T-12          | [+] Message the group, or @ an agent   |
+----------------------------+----------------------------------------+
```

- **Sidebar:** Lead pinned at the top, like a chief of staff, then **Needs you** (every approval and question waiting on this person), then every chat with its last message and an unread marker. Each agent's row shows a live status (working, on a call, waiting, needs you, idle). Search and **+** sit at the top; your profile and the role switcher sit at the bottom.
- **An agent's own chat:** click any agent to open it. Ask what it's doing and it answers from its task list without stopping work. Give it new work and it goes to the front of its queue. Every task appears as a card with an ID, so a change or a cancel always names the task it applies to (section 3). Staff can also voice chat with an agent here, one at a time.
- **Group chats:** **+** starts one with two to six agents and any teammates. A new request from a customer opens a case with its own group chat, and replies and follow-ups join the case they belong to (section 3). Email and texts start with Lead, which adds the agents it needs; calls start with Phone. Type @ to pick an agent or reply to an agent's message; write without an @mention and Lead (or a routing call, if Lead isn't in the group) picks who answers. Handoffs, task cards, approval cards with editable drafts, and result cards (a policy, a premium change, a claim) appear in order.
- **The agent's screen** slides in beside the chat while an agent works in a browser or on a call: Portal's browser or Phone's live call, with tabs for the customer's record and the agent's activity log.
- **Agent profiles:** click an agent's name at the top of its chat to see its job and instructions, who it may hand work to, its tools and their policies, its queue, its memory and everything it has done. Admins add or edit agents here.

**Agents work at the same time.** Each agent does one task at a time, like a person, and the rest wait in its queue. Different agents work in parallel, so Portal can file an endorsement while Phone takes a call and Intake reads the next email. A task waiting for approval frees its agent; when the decision arrives, the task queues to resume and picks up from its saved state, never from whatever is on the screen (section 3).

**Product rules:**
1. **If a step makes staff open another app, it's a bug.** The end-to-end test checks this: the insurance flow completes without leaving OpsDeck, and every email, text, call and portal step shows in its chat.
2. **Existing systems remain the source of truth.** OpsDeck reads and writes through the client's APIs, or through the website when there's no API, and never becomes the system of record. It does keep copies of customer information in its own records (chats, call transcripts, document text and search indexes, approvals, the audit log), so those stay in the client's own deployment (decision 3) and need a retention policy before production. There's nothing to migrate, and if OpsDeck is down the old tools still work.
3. **Every finished piece of work shows a receipt:** time from arrival to done, which agents worked on it, the systems they touched, what staff did, and the model cost. The cost counts every model call made for the work (routing, retries, handoffs, each agent's runs) plus known outside costs, such as call minutes or an outside agent's reported cost. A receipt might read "four systems, two approvals, three minutes, under a cent", but figures in this plan are illustrative until real receipts exist.

**For founders:** whatever they've already built plugs in. Their APIs and tools connect by URL as MCP servers and become available to agents once an admin reviews them. Their own agents can join through OpsDeck's tested AG-UI integration contract (section 5), get their own chat in the sidebar and join group chats. OpsDeck enforces approvals for tools it executes; actions an outside agent performs with its own backend remain outside that enforcement. Each client company gets its own deployment, branded with the founder's or the client's name, logo and color.

**Demo props are the outside world.** The customers and the carrier don't use OpsDeck, so the demo plays them with labeled props: the customer's phone (a drawer where the presenter texts or calls in as a customer), the customer's email inbox (Mailpit) and the carrier's website, which staff only see through Portal's screen.

---

## 1. Decisions

| Topic | Decision |
|---|---|
| Name | OpsDeck (working name; may change before launch) |
| Product | A messaging-style workspace for the client's staff, like OpenBot or Grok Bot: click an agent to open its own chat, or start a group chat with several agents. The working agent's screen slides in beside the chat. See section 0. |
| Base | Written from scratch. The interface follows CopilotKit's OpenBot (MIT), and we may copy UI components from its public repo, with its MIT notice in `NOTICE`. Its backend isn't used: its conversations and memory depend on CopilotKit Intelligence, which is licensed separately. The chat model follows Grok Bot's pattern, but none of its artwork or names. No code or files from any employer, ever. |
| Runtime | Bun 1.3, with Bun workspaces for the monorepo |
| API | Hono on Bun, REST plus Server-Sent Events for live steps |
| Web | React, Vite, Tailwind, shadcn/ui, TanStack Query |
| Database | Postgres 16 with pgvector (`pgvector/pgvector:pg16`), using Drizzle ORM and its migrations |
| Shared types | zod schemas, state machines and fixtures in `packages/shared`: the contracts both the API and the web app build against (section 9) |
| Model | The cheapest model that passes our bake-off (section 4). Provisional default: DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash-1017`), roughly $0.002 per task. Set with `OPSDECK_LLM_MODEL`. |
| Model API | Any OpenAI-compatible Chat Completions endpoint (the format nearly every cheap provider speaks), through the official `openai` npm client with a configurable base URL. OpenRouter is the default, so one key reaches every candidate model. `.env.example` has presets for DeepSeek, Groq, Gemini, OpenAI and Ollama (free, local). |
| Agent loop | Our own tool-calling loop behind a small model-adapter interface. No agent framework, because the harness is the product. |
| Agents | Five agents per vertical (lead, intake, portal, comms, phone), each with one job, its own tool allowlist (including whom it may hand work to) and its own chat, working with people in group chats. Agents work in parallel, one task each by default. Outside agents can join through a tested AG-UI contract. |
| Execution | Every unit of work is a task with a stable ID. A running task leases its agent's slot and its chat's turn; decisions only queue work; edits create immutable draft revisions; writes go through a journal with reconciliation. See section 3. |
| Integrations | Each integration is an MCP server over Streamable HTTP, so built-in and user-added servers work the same way. Tools from added servers start as approve until an admin reviews them. |
| Browser | A local Chromium driven by Playwright, with no key and no per-hour cost. Writes use fixed scripts. Hosted browsers and cloud desktops (Browserbase, Steel, Orgo) are a production option, not a dependency. |
| Messaging | Email goes out over real SMTP and shows in the chat; locally, Mailpit catches it, standing in for the customer's inbox. SMS goes through a messaging server with a mock transport (the customer's phone, a demo drawer in the UI), or Twilio when keys are set. |
| Voice | Voice is a transport around the same loop. v0.1: calls in the browser using its built-in speech recognition and synthesis, with no key. v0.2: real phone numbers through Twilio ConversationRelay. |
| No-key mode | A scripted mock model plays each vertical's scenario, so the demo and the end-to-end test run with no API key |
| Tests | vitest for the API, against PGlite (in-memory Postgres with pgvector, so no Docker is needed), including concurrency and crash-injection tests, plus Playwright end-to-end tests |
| Lint and types | Biome (lint and format) and `tsc --noEmit` |
| License | MIT |
| Publishing | A personal GitHub account. |
| Hosting | One deployment (containers and database) per client company, branded from settings. Shared hosting for many clients comes later. |
| Delivery | Codex builds the scheduler, gateway and recovery; Claude Code builds the workspace UI and connectors; both work against shared contracts agreed first, and Roshan integrates. See section 9. |

**Changes from the spec:** the spec asked for the Anthropic SDK and `ANTHROPIC_API_KEY`. OpsDeck runs on the cheapest capable model instead. It still needs only one key, and none at all in mock mode. The agent chat panel becomes a messaging-style workspace where five agents each have their own chat and work with staff in group chats, each piece of work ends with a receipt, outside agents can join over AG-UI, and the plan adds SMS and voice. The spec didn't ask for any of these.

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph WEB[apps/web: the AI team on one screen]
    SB[Sidebar: Lead, agents, group chats] --- CHAT[Chat: an agent's own, or a group]
    CHAT --- SCR[Agent's screen: browser, call, activity]
    AP[Agent profiles + admin]
  end
  PHONE["Customer's phone, a demo prop"] -- texts + voice --> INB
  WEB -- REST + SSE --> API
  subgraph API[apps/api: the harness]
    INB[Inbound: dedup, case linking] --> SCHED[Scheduler: tasks, agent slots, chat turns]
    TEAM[Agent team + handoffs] --> SCHED
    SCHED --> LOOP[Agent loop]
    LOOP --> GW[Gateway]
    GW --> POL[Policies + roles]
    GW --> APR[Approvals + revisions]
    GW --> JRN[Write journal + reconciliation]
    GW --> AUD[Audit log]
    LOOP --> CTX[Context + memory]
  end
  LOOP <-- OpenAI-compatible API --> LLM[(Cheap model via OpenRouter, or mock)]
  EXT["A founder's own agent, optional"] -. AG-UI .-> TEAM
  GW -- MCP --> CRM[CRM server]
  GW -- MCP --> EM[Email server]
  GW -- MCP --> MSG[Messaging server]
  GW -- MCP --> DOC[Documents server]
  GW -- MCP --> PS[Portal server]
  EM -- SMTP --> MP["Mailpit, the customer's inbox in the demo"]
  MSG -.-> TW[Twilio, optional]
  PS -- Playwright --> PORTAL[Legacy portal website, no API]
  API --- PG[(Postgres + pgvector)]
```

### The one rule: every action goes through the gateway

```text
an agent proposes a tool call (handoffs included)
  -> is the tool, or the handoff's target, on this agent's allowlist? (if not: error result, audited)
  -> validate input against the tool's zod schema (bad input returns an error result)
  -> look up the tool's policy and check its conditions (amount, consent on file, time of day):
       block   -> error result "blocked by policy", audited
       auto    -> go to execution
       approve -> save the approval with revision 1; the task waits and releases its slot and chat turn; audited
  -> a person approves a specific revision, edits (creating a new revision) or rejects; the decision only queues the task
  -> the task resumes once it can claim its agent's slot and the chat's turn again
  -> execution: re-check that the revision is current and approved, the hash, the policy against current data,
     the approver's role, expiry and cancellation
  -> journal the dispatch with an idempotency key, call the tool, record the outcome (unknown outcomes are reconciled), audited
  -> tool result back to the model -> next step
```

### Rules the harness never breaks
1. **The model never executes anything.** All tools, including our internal ones, run through `gateway.call()`.
2. **Every tool call gets a result:** success, error, denied, rejected or timed out. All results for one assistant turn go back together before the next model call.
3. **Approve what you saw.** An approval names an immutable draft revision and its hash. Edits create new revisions, an approval of a stale revision is rejected, and execution uses exactly the approved revision (section 3).
4. **Writes are journaled, not assumed.** Each write is recorded before dispatch with an idempotency key. After a crash, a write with an unknown outcome is reconciled against the outside system before anything is retried, and a person decides when that can't settle it (section 3).
5. **Decisions only queue work.** Approving, rejecting or cancelling records the decision and queues the task; nothing executes inside the request. Run state lives in Postgres, so a decision can come hours later or after a restart.
6. **Execution re-checks after any wait.** The approval revision, the payload hash, the policy against current data, the approver's role, expiry and cancellation are all checked again just before dispatch.
7. **Append-only history.** Assistant messages, including tool calls and any reasoning data the provider returns, are stored exactly as received and never edited. The adapter sends reasoning data back where a provider requires it, because some models reject a tool-calling turn without it.
8. **The audit log is append-only and hash-chained.** A database trigger blocks updates and deletes, and each row stores the previous row's hash.
9. **Tool output is data, not instructions.** Emails, PDFs and portal pages can't grant permissions. The policy engine is what enforces permissions, not the prompt.
10. **Each agent gets only its own tools.** The gateway checks every call, including each handoff's target, against the calling agent's allowlist, so a prompt can't borrow another agent's powers.
11. **Customers only receive what a send tool delivered.** The server, never the model, sets each message's direction, and internal messages have no delivery path.

### The agent team and chats

Every vertical has the same five agents, with its own labels and prompts. Each has one job, only the tools for it, and its own chat. Each new customer request opens a case with a group chat where they work with staff:

| Agent | Job | Tools | May hand work to |
|---|---|---|---|
| **Lead** | Opens a case for each new request, plans, hands off, watches deadlines, closes cases with a CRM note, and briefs staff in its own chat | Cases, memory, `add_note`, `handoff` | Any agent |
| **Intake** | Gathers the facts | Reads from CRM, email and documents; memory; `handoff` | Portal, Comms |
| **Portal** | Works the legacy portal in its own browser | Portal tools only | Nobody |
| **Comms** | Writes to the customer | Email and SMS drafts and sends | Nobody |
| **Phone** | Answers and makes calls | Reads from CRM and documents; `handoff` | Portal, Comms |

- **Handoffs are tool calls.** `handoff(to, brief)` creates a child task for the target, posts a visible message in the chat ("@Portal: add the 2024 CR-V, VIN …, to policy P-1001") and starts the target with that brief instead of the whole history, which keeps prompts small for cheap models. Handing work to an agent outside the group adds it to the group. An agent in its own chat that needs teammates starts a group chat with them and links it. The gateway checks the target against the agent's allowlist, and the parent releases its slot and the chat turn (section 3).
- **Who answers in a group.** Type @ to pick an agent, or reply to an agent's message to answer it. Write without an @mention and Lead decides who takes it; if Lead isn't in the group, one cheap routing call picks the agent whose job fits. Staff can also @mention a teammate, answer an agent's question or take over.
- **Approvals show in the chat.** Approval cards appear where the work is and @mention whoever can approve, and every pending one also collects under Needs you, so asking a supervisor doesn't need Slack or Teams.
- **Least privilege.** An instruction hidden in a customer's email reaches Intake, which can't send anything. Comms can send, but can't touch the portal. Phone can talk, but can't change a record.
- **Working at the same time.** Agents run in parallel; each has one slot by default, and tasks in one chat take turns. Section 3 defines exactly what a running task holds, what releases it, and how waits resume.
- **Outside agents.** An agent built elsewhere can join through the AG-UI contract (section 5).
- **Measured, not assumed.** The bake-off runs every task with the team and with a single agent holding every tool, and reports pass rate and cost for both.

### Channels: browser, email, SMS, voice

- **Browser.** The portal server drives a local Chromium with fixed Playwright scripts. Writes are deterministic, and an approval shows exact form fields rather than "click element 42". Screenshots stream into the chat, and Portal's screen shows the page it's on. Microsoft's Playwright MCP server can be attached by URL as an optional read-only research browser. None of this needs a key.
- **Email.** `send_email` really sends over SMTP, and the sent message shows in the chat. Locally, Mailpit catches every message and stands in for the customer's inbox; staff never need to open it. In production, the SMTP settings point at any provider. Replies join their case through a case-tagged reply-to address and the email's thread headers (section 3).
- **SMS.** A text joins the customer's open case or opens a new one, following the rules in section 3. The messaging server has two transports. `mock`, the default, delivers texts to the customer's phone, a demo drawer where the presenter replies as the customer. `twilio` sends real texts and receives replies through a webhook once keys are set.
- **Voice.** A call is a transport around the same loop: speech becomes text, the harness works on text, and replies are spoken. A call opens or joins a case, the Phone agent answers, and the live transcript streams in. When every line is busy, the caller can leave a voicemail (section 3). Staff can also voice chat with any agent from its own chat, one agent at a time and not in group chats. In v0.1, calls run in the browser with its built-in speech recognition and synthesis, so the presenter can phone in as the customer from the customer's phone, or answer when an agent calls out. v0.2 adds real phone numbers through Twilio ConversationRelay, which handles speech and interruptions and exchanges text with us over a WebSocket, plus Twilio's browser calling SDK so staff can take calls themselves in OpsDeck.
- **Callers never wait on an approval.** On a call, the Phone agent only uses fast, read-only tools. Anything that needs a person is handed to another agent's queue, and the caller is told they'll get a text once it's decided.

---

## 3. Execution contract

The chat interface sits on top of this contract. The scheduler, gateway and recovery code implement it, and the shared schemas in `packages/shared` encode it (section 9).

### Cases, tasks and chats
- **Case:** one piece of customer work, such as Smith's new car. A case has a customer contact, a status, a deadline and exactly one group chat.
- **Task:** one unit of work for one agent, such as "fill in Smith's endorsement". A task has a stable ID (T-12), an agent, a chat, a case if it belongs to one, the person who asked for it, a parent task if a handoff created it, the tasks it depends on, and its saved state: the record it's working on and its last completed step.
- **States:** `queued`, `running`, `waiting` (for an approval, a child task, a dependency or a person's answer), `done`, `failed` and `cancelled`. A waiting task goes back to `queued` when what it waits for is settled.
- The chat shows every task as a card with its ID, its state, and buttons for status and cancel.

### What a running task holds
- **Its agent's slot.** Each agent has a capacity, one by default. Portal's capacity is its number of browsers and Phone's is its number of lines, both one in v0.1. The browser belongs to the slot, not to the task.
- **Its chat's turn.** A chat has one turn, so agents in it never act at once.
- **Both or neither.** The scheduler starts a task only by claiming a free slot and the chat's turn in the same database transaction. No task holds one while waiting for the other, so the two can't deadlock.
- **Leases with heartbeats.** Both claims expire if their worker stops heartbeating. The task then goes back to `queued` and resumes from its saved state (recovery, below).
- **Released by:** finishing, failing, cancellation, and every kind of wait. A waiting task holds nothing.
- **Handoffs release the parent.** `handoff` creates the child task and ends the parent's step. The parent either finishes or waits for the child, and either way it releases its slot and the chat turn, so the child can take the turn. A parent can't block its own handoff.
- **Order.** In each chat, resuming tasks go first, then queued tasks by priority and arrival time.

### Approval waits and resumption
1. The gateway saves the approval with revision 1, and the task waits, releasing its slot and the chat turn. Portal can open Lee's claim in the same browser.
2. A decision only records itself and queues the task. Nothing executes inside the approval request.
3. The task runs again once the scheduler can claim a Portal slot and the chat's turn.
4. It rebuilds from saved state, never from the screen. Portal reopens the record by its saved ID, fills the fields from the approved revision, reads the current quote and compares it with the quote the approver saw. If the quote changed, nothing is submitted: the approval goes stale, and a new approval shows the new numbers.
5. The gateway re-checks everything before dispatch (next).

### Checks at execution time
Just before a write is dispatched, after any wait, the gateway confirms that:
- the approval is still approved, unexpired (24 hours by default) and for the latest revision;
- the payload's hash matches that revision;
- the tool's current policy still allows it with current data: consent on file, quiet hours in the recipient's time zone right now, amount limits;
- the approver's role is still sufficient for the payload;
- the task hasn't been cancelled and its dependencies are met.

If any check fails, nothing is dispatched, the approval is invalidated with the reason, and the agent is told.

### Editable drafts are revisions
- An approval is a list of immutable revisions. Revision 1 is the agent's proposal, and each edit saves a new revision with its editor, time, payload and hash. Nothing is overwritten.
- The card shows the revision it displays, and approving sends that revision's number and hash. If a newer revision exists, the server rejects the approval as stale and shows the newer one.
- An edited payload is validated against the tool's schema and the current policy before it can be approved. An edit that raises a claim over $600 needs the higher approver.
- Execution uses exactly the approved revision, never "the latest". The agent's tool result says what was actually sent.
- The audit log keeps the original proposal, every revision and the decision.

### Status, new work, changes and cancellation
A message in an agent's own chat is one of four things. A cheap routing call decides which, and asks when it's unsure:
- **Status question.** Answered from saved task state, without taking the agent's slot or interrupting its work.
- **New work.** Becomes a new task at the front of the agent's queue. It never preempts a running task.
- **A change to a task.** Applies to one task, picked by replying to its card or chosen when the agent asks. A queued or waiting task takes the change before it runs again; a running task sees it at its next step. The change invalidates that task's pending approvals.
- **Cancel.** Always names a task ID: the card's Cancel button, or "stop" in chat, which asks which task when more than one is active. It never guesses.

Cancellation rules:
- **Who:** the person who asked for the task, an approver, or an admin.
- **When:** queued and waiting tasks stop at once. A running task stops at its next step, never in the middle of a tool call.
- **Approvals:** the task's pending approvals are invalidated and can't be approved later.
- **Children:** queued and waiting children are cancelled too, running children stop at their next step, and finished children stay finished.
- **Writes already dispatched** are reconciled, not assumed undone. The task ends as, for example, "cancelled after: endorsement submitted (confirmation E-5521)". Undoing a finished action is a new task with its own approval.

### Phone when every line is busy
Phone answers one call per line, and v0.1 has one line. When every line is busy, the caller hears a short message offering a voicemail. The voicemail opens or joins the caller's case, and Phone calls back when a line frees up, or Comms texts if the caller asks for that and consent is on file. In production, more lines mean more simultaneous calls, or calls overflow to a person.

### Inbound messages: create, join or attach
1. **Deduplicate.** Every inbound message keeps its source ID (the email's Message-ID, Twilio's message or call SID, the mock transport's ID), with a unique key on channel and source ID. A webhook retry changes nothing.
2. **Join when the link is clear.** An email reply joins the case named in its reply-to address (tagged with the case ID) or found through its In-Reply-To and References headers. A text or call from a number with exactly one open case joins that case.
3. **Ask when it isn't.** If the customer has several open cases, Lead suggests one, and the message waits under Needs you until a person confirms.
4. **Attach messages that need no action.** "Thanks", "ok" or an emoji is attached to the customer's most recent case, even a recently closed one, without reopening it or starting any task. A cheap classification call decides; when it's unsure, the message goes to Lead as a question, not into a new case.
5. **Otherwise open a new case,** with Lead for email and texts, or with Phone for calls.

### What the customer can see
The customer is a contact on the case, not a chat member, and never sees OpsDeck. The server, never the model, sets each message's direction:
- **From the customer:** created only by ingestion.
- **To the customer:** created only when a send tool executes and the channel accepts the message. On a call, Phone's spoken replies count too: Phone can talk without approval, but it has no write tools and can only promise follow-ups ("you'll get a text once it's decided").
- **Internal:** everything else, including agents' work, approvals and staff notes. Internal messages have no delivery path.

### Writes that survive a crash
Exactly-once delivery to an outside system isn't possible, so every write goes through a journal:
1. Before dispatch, the gateway records the execution as `dispatching`, with an idempotency key built from the task, the tool call and the revision hash.
2. It calls the tool, passing the key wherever the outside system accepts one.
3. A clear answer is recorded as `succeeded` or `failed`.
4. After a crash, anything still `dispatching` becomes `unknown`, and its task can't continue until the outcome is settled.
5. Settling depends on the protection every write tool must declare:
   - **Idempotent:** the system honors our key, so resending with the same key is safe.
   - **Reconcilable:** a check looks for evidence the write happened: the OpsDeck reference in the portal's endorsement notes, the Message-ID in Mailpit's API, the message in the mock SMS log. Found means `succeeded`. Not found allows a retry only if the check is authoritative.
   - **Manual:** a person decides under Needs you ("Did this go through?").

Nothing with an unknown outcome is ever retried blindly.

### Dependencies
A task can depend on another task's verified result. Comms' confirmation email depends on Portal's submit ending `succeeded` with a confirmation number read back from the portal, and the draft includes that number. So the email can't be drafted, approved or sent before the portal confirms.

### Recovery after a restart
Leases expire, and running tasks go back to `queued` and resume from their last saved step. Executions still `dispatching` are settled first, as above. Approvals, revisions and waiting tasks are untouched.

---

## 4. Agent loop on cheap models

Cheap models make more tool-calling mistakes than frontier models: malformed arguments, the wrong tool, stopping early. OpsDeck doesn't depend on the model being careful. The gateway validates every call, policies are enforced in code, and every write follows its policy, which by default means waiting for a person. A weak model can waste a step, but it can't send an email nobody approved. That's the pitch to founders: safety lives in the harness, so the model can be the cheapest one that gets the work done.

- **Adapter interface:** `stream({ system, messages, tools })` returns normalized events: text, tool call started, argument fragment, tool call done, reasoning, usage, finish. The loop only sees these events.
  - `openai-compat` covers every provider that speaks Chat Completions, using the official `openai` npm client with streaming and usage reporting turned on.
  - `mock` plays a script for each vertical through the same interface.
  - Supporting another API style later means adding one adapter file.
- **History in our own format:** messages are stored provider-neutral in Postgres (text, tool calls, tool results, reasoning data). Changing the model mid-conversation, or replaying a conversation on another model in the bake-off, just works.
- **Tool calls:**
  - Streamed argument fragments are joined by index, then parsed and validated with zod before the gateway sees them.
  - Bad JSON, a schema mismatch or an unknown tool name returns an error result that says what was wrong, so the model can correct itself. After two failed attempts at the same step, the run moves to `OPSDECK_LLM_FALLBACK_MODEL` if one is set, or stops and asks the operator.
  - Each agent sees only its own tools (4 to 8), with plain names and descriptions, sorted by name. Cheap models choose worse as the list grows, which is one reason for the team design.
  - Parallel tool calls are allowed. Each one still goes through the gateway.
- **Finish reasons:** `tool_calls` goes to the gateway and `stop` ends the run. Some providers report `stop` while returning tool calls, so the loop checks for tool calls first. `length` means the arguments may be cut off, so no tool runs and the step is retried once with a higher output limit. `content_filter` and provider errors stop the run and show the reason. The step budget is 25 per run.
- **Retries:** rate limits and 5xx errors retry with backoff, then switch to the fallback model if one is set.
- **Caching and cost:**
  - The system prompt (base rules plus the vertical's block) and the tool list stay byte-identical across steps, so providers' automatic prefix caching applies. On DeepSeek, cached input costs a twentieth of the normal price.
  - Volatile content goes last: time, the case and retrieved memory.
  - Usage comes from the last stream chunk. Cost uses OpenRouter's public price list, or per-token prices set in `.env` for other providers. Every run shows its tokens, cache hits and cost, and receipts add up every run made for the work.

**Configuration (`.env`):**

```bash
OPSDECK_LLM_API_KEY=                # blank means mock mode
OPSDECK_LLM_BASE_URL=https://openrouter.ai/api/v1
OPSDECK_LLM_MODEL=deepseek/deepseek-v4.1-flash-1017
OPSDECK_LLM_FALLBACK_MODEL=         # optional: used after repeated bad tool calls or provider errors
```

### Bake-off: how the default model is chosen

`bun run bakeoff` runs each vertical's hero task several times per model through the real harness, once with a single agent holding every tool and once with the team, using a test user who approves everything. Code then checks the end state: the right record changed, the right email went to the right person, nothing blocked was attempted, nothing was written without approval, and nothing was written twice. The output is a table of pass rate, steps, tokens, cost per run and **cost per completed task**, for each model and each setup. Price per token can mislead, because a model that needs three tries costs three times as much. The default model becomes the cheapest one that passes every run with the team. The single-agent runs show what the team costs in tokens, and the table goes in the README.

Candidates, with OpenRouter prices checked on 2026-11-30 (per million tokens; "per task" assumes about 60k input and 3k output tokens with no caching, so real runs should cost less):

| Model | Input | Output | Per task |
|---|---|---|---|
| `upstage/solar-mini-4-5` (new on OpenRouter last week, unproven) | $0.010 | $0.040 | $0.0007 |
| `deepseek/deepseek-v4.1-flash-1017` (provisional default) | $0.020 | $0.200 | $0.0018 |
| `qwen/qwen3.7-flash` | $0.030 | $0.130 | $0.0022 |
| `z-ai/glm-5.3-flash` | $0.036 | $0.081 | $0.0024 |
| `openai/gpt-oss-120b` (open weights, can be self-hosted) | $0.050 | $0.250 | $0.0037 |
| `openai/gpt-5-nano` | $0.050 | $0.400 | $0.0042 |
| `openai/gpt-6-luna` (fallback candidate) | $0.100 | $0.500 | $0.0075 |

At no cost: OpenRouter's `:free` models (rate-limited, and free endpoints may log prompts, so fictional data only), or Ollama on the laptop (`gpt-oss:20b`, needs about 16 GB of memory, slower and less reliable).

---

## 5. Integrations (MCP servers)

| Server | Tools (risk class, default policy, write protection) |
|---|---|
| **CRM** | `search_customers`, `get_customer`, `list_open_items` (read, auto) · `add_note` (append-only write, auto, idempotent) · `update_customer` (write, approve, idempotent, checks the record's version) · `delete_customer` (destructive, block) |
| **Email** | `list_inbox`, `get_thread` (read, auto) · `draft_email` (internal draft, auto) · `send_email` (external, approve; reconcilable through Mailpit's API in the demo, manual in production unless the provider offers a sent-mail API) |
| **Messaging** | `list_messages`, `get_conversation` (read, auto) · `send_sms` (external, approve; blocked without consent on file, during quiet hours, or after an opt-out; reconcilable on the mock transport, manual on Twilio) |
| **Documents** | `search_documents` (pgvector), `get_document` (OCR text), `list_customer_documents` (read, auto) |
| **Portal** (no API) | `portal_find_record`, `portal_open_record` (read, auto) · `portal_fill_form` (fills but doesn't submit, auto) · `portal_submit` (external, approve; reconcilable, because every submission carries the OpsDeck reference in the form's notes field). Each step returns a screenshot that streams into the chat. |
| **Internal** (not MCP) | `remember_customer_fact`, `recall_customer`, `search_past_cases`, `update_case`, `handoff` (targets set per agent) |
| **Playwright MCP** (optional: Microsoft's server, attached by URL and classified by us) | `browser_navigate`, `browser_snapshot` (read, auto) · clicks and typing (approve) |

The portal tools are fixed Playwright scripts rather than free-form clicking, so they're fast and reliable on a live demo. Free-form browsing is limited to the optional Playwright MCP server, used as a read-only research tool.

**Policies with conditions:** a policy can depend on the tool's input or on looked-up data. For example, a claim under $600 with coverage confirmed can close automatically while larger ones need an approver, and a text needs consent on file and can't go out between 9pm and 8am in the recipient's time zone. Policies are evaluated when a call is proposed and again just before it executes (section 3).

**Add a tool by URL:** the Connected tools page (admin) takes an MCP server URL, connects to it and lists its tools. Every new tool starts as `approve`, whatever the server says about itself; MCP's read-only hints are shown to the admin but not trusted. An admin reviews each tool, classifies it (read, write, external or destructive) and sets its policy, and only a reviewed read can run automatically. Write tools also need a declared protection, and custom tools default to manual. This is also how a founder brings in what they've already built: a voice agent, a document model or an internal API, wrapped as an MCP server, shows up in the same chats under the same policies and audit log.

**Outside agents: the tested AG-UI contract.** Outside agents can join through OpsDeck's tested AG-UI integration contract. OpsDeck enforces approvals for tools it executes; actions performed by an external agent's own backend remain outside that enforcement.
- **Required:**
  - The agent accepts the tools OpsDeck passes at run time (`RunAgentInput.tools`) and calls them through tool-call events.
  - It continues when OpsDeck sends a tool result in a new run, including a result saying an approver edited the input, rejected it, or a policy blocked it.
  - It works with one remote thread per OpsDeck task, so a task waiting for approval never blocks the agent's other work. AG-UI blocks new input on a thread with an open interrupt, so tasks can't share a thread.
- **Continuation:** if the agent keeps state across runs on a thread, OpsDeck continues on that thread. If not, OpsDeck replays the stored messages. The check records which.
- **The agent's own approvals:** when the agent raises an AG-UI interrupt for an action of its own, the card says the approval is enforced by that agent, not by OpsDeck. OpsDeck answers every open interrupt in one resume and respects each interrupt's expiry.
- **The check:** when an admin adds an endpoint, OpsDeck asks for its capabilities where the agent supports discovery. A missing answer counts as unknown, not as a pass. It then runs a short scripted task: a read tool, a write that waits for approval, an edited approval, a rejection, and a continuation after a simulated restart. An agent that fails a required item can chat but gets no OpsDeck tools. Results show on its profile, and outside agents start with read-only tools until an admin grants more.
- **What the reference agent proves:** `examples/outside-agent/` passes the check in CI, which shows the contract works. It doesn't establish that every framework is compatible; each agent has to pass the check itself.

---

## 6. Data model (Postgres)

| Table | Purpose |
|---|---|
| `settings` | Active vertical, model settings and branding (product name, logo, color) |
| `users` | Seeded demo users with roles: `viewer`, `operator`, `approver`, `admin`. A role switcher stands in for login. |
| `agents` | Each vertical's team: name, job, avatar, instructions, tool allowlist, handoff targets, capacity (browsers for Portal, lines for Phone), optional model override, and for an outside agent its AG-UI endpoint and check results |
| `integrations` | Name, URL, enabled flag, health, last sync, tool count |
| `tool_policies` | Tool name, review status, risk class, mode (`auto`, `approve`, `block`), conditions, minimum approver role, and for writes the declared protection (idempotent, reconcilable, manual) |
| `cases` | One piece of customer work: customer contact, status, owner, deadline, priority and its group chat |
| `inbound_messages` | Every message received, unique by channel and source ID: external thread or phone number, classification (needs action, no action, unlinked), linked case and raw payload |
| `chats`, `chat_members`, `messages` | Chats are direct (one person and one agent) or group (two to six agents plus staff). Members are staff and agents only; the customer is a contact on the case. Every message has an author, a channel (email, text, call, portal, chat) and a server-set direction (from the customer, to the customer, internal). Messages use OpsDeck's provider-neutral format, with tool calls and any reasoning data kept exactly as received. Append-only. |
| `tasks` | Stable ID, agent, chat, case, requester, parent task, dependencies, state, wait reason, priority and saved state |
| `leases` | Agent-slot and chat-turn leases: holder task, heartbeat and expiry |
| `runs`, `run_events` | A task's model runs (model, budget, tokens and cost), plus an ordered event stream the UI can replay after reconnecting |
| `tool_executions` | The write journal, one row per tool call: idempotency key, approved revision, input, status (`dispatching`, `succeeded`, `failed`, `unknown`), output, and how an unknown outcome was settled |
| `approvals`, `approval_revisions` | An approval's status and decision (who, when, which revision and hash, why), plus its immutable revisions: the agent's proposal and every edit with its editor, payload and hash |
| `audit_log` | Who (person or agent), what, which tool, inputs, outputs and decision, with timestamp and hash chain. Append-only. |
| `calls` | Channel (browser or phone), direction, other party, line, transcript, disclosures given, voicemail and linked case |
| `memories` | Per-customer facts and notes with embeddings |
| `documents`, `document_chunks` | Document OCR text and chunk embeddings for search |

**Embeddings:** computed locally (transformers.js running MiniLM, 384 dimensions), so no second API key is needed. This gets a spike in Stage 2. If it doesn't work under Bun, we fall back to Postgres full-text search, with embeddings precomputed at seed time.

---

## 7. File tree

```text
opsdeck/
├─ apps/
│  ├─ api/                     Bun + Hono: harness, gateway, REST + SSE
│  │  ├─ src/
│  │  │  ├─ index.ts           server entry
│  │  │  ├─ app.ts             Hono app, routes
│  │  │  ├─ routes/            runs, chats, cases, tasks, approvals, audit, integrations, settings, webhooks
│  │  │  ├─ harness/           loop.ts, team.ts, scheduler.ts (tasks, slots, chat turns, leases), commands.ts,
│  │  │  │                     context.ts, events.ts, model/ (adapter, openai-compat, ag-ui, mock, pricing)
│  │  │  ├─ gateway/           gateway.ts, policy.ts, approvals.ts (revisions), journal.ts, reconcile.ts, audit.ts
│  │  │  ├─ channels/          ingest.ts (dedup, case linking), delivery.ts, voice sessions
│  │  │  ├─ agui/              the conformance check for outside agents
│  │  │  ├─ mcp/               manager.ts (connect by URL, list tools, review, health)
│  │  │  ├─ tools/             internal tools (memory, cases, handoff)
│  │  │  ├─ memory/            embeddings, retrieval
│  │  │  └─ db/                Drizzle schema, migrations, seed runner
│  │  ├─ test/                 vitest suites (PGlite), recorded provider streams, concurrency and crash tests
│  │  └─ evals/                bake-off: hero tasks × models, cost per completed task
│  ├─ web/                     React + Vite + Tailwind + shadcn
│  │  └─ src/                  pages/ (workspace, admin), components/ (ChatList, Chat, NewGroupChat,
│  │                           AgentProfile, AgentScreen, TaskCard, ApprovalCard, ResultCards, Receipt,
│  │                           BrowserView, CallView, VoiceChat, CustomerPhone, VerticalSwitcher), lib/
│  └─ portal/                  the legacy portal website: server-rendered,
│                              deliberately dated, no API
├─ packages/
│  ├─ shared/                  contracts: zod schemas, state machines and fixtures (messages, cases,
│  │                           tasks, leases, approvals, tool results, run events, receipts)
│  ├─ mcp-servers/
│  │  ├─ kit/                  small helper used by the 10-minute integration guide
│  │  ├─ crm/  email/  messaging/  docs/  portal/
│  └─ verticals/               seed data, labels, agent teams and scenarios:
│                              insurance/ healthcare/ legal/ accounting/
├─ docs/
│  └─ decisions.md             why each choice was made, and what we turned down
├─ examples/
│  └─ outside-agent/           the reference AG-UI agent that proves the contract
├─ e2e/                        Playwright: the M1 slice and the insurance flow, on one screen
├─ docker-compose.yml          postgres, api (also serves web), 5 MCP servers, portal, mailpit
├─ .env.example                one LLM key (blank means mock mode), model presets, optional Twilio keys
├─ .github/workflows/ci.yml    lint, typecheck, unit, concurrency and e2e tests
├─ .github/CODEOWNERS          who reviews which paths (section 9)
├─ biome.json  tsconfig.base.json  package.json
└─ README.md  LICENSE  NOTICE
```

Compared with the original spec, this adds `apps/portal`, `packages/verticals`, `e2e/`, `examples/`, `apps/api/evals/` and `docs/`.

---

## 8. Vertical templates

A dropdown switches seed data, labels, integration names, agent names, example prompts and the scripted scenarios. All data is fictional.

| Vertical | "Customer" label | Legacy portal | Hero task | Phone or text moment |
|---|---|---|---|---|
| **Insurance agency** (built first) | Policyholder | Carrier portal | "Add the new vehicle from this email to the Smith policy and send the new premium" | A policyholder calls to report a fender-bender; the claim is filed after approval and the claim number goes out by text |
| Healthcare clinic | Patient | Payer portal | "Finish the prior auth for patient 1042" | The patient gets a text when the auth is approved |
| Law firm | Client | Court e-filing portal | "Open the new client intake: conflict check, engagement letter" | The agent calls the new client to confirm intake details |
| Accounting firm | Client | Bank / tax portal | "Chase unpaid invoices over 30 days" | Payment reminders by text, never during quiet hours |

### The insurance demo flow
Everything below happens on one screen. The presenter also plays the customers, using the customer's phone. Figures are illustrative until measured.
1. Lead's own chat, pinned at the top of the sidebar, shows a briefing: a new email from Smith ("Bought a 2024 CR-V, please add it to my policy", 4-hour deadline), and Lead has opened a case with a group chat for Intake, Portal and Comms.
2. Intake finds the policyholder in the CRM and pulls the declarations page. Lead hands off to Portal (T-12) and gives Comms the confirmation email (T-13), which depends on T-12. Portal's screen slides in as it starts the endorsement.
3. Meanwhile a second policyholder, Lee, calls from the customer's phone about a fender-bender. Phone answers in a new case, and the sidebar shows Portal working and Phone on a call at the same time.
4. Portal fills in the endorsement, reads back the premium change and asks to submit. T-12 waits for approval and Portal is free. After the call, Phone hands the claim filing to Portal (T-21), which starts it in the same browser.
5. Clicking Portal opens its own chat. Asked what it's working on, it answers from its task cards (T-21 running, T-12 waiting for approval) without interrupting anything.
6. The approver approves T-12's revision 1, which queues it. When T-21 stops to wait for its own approval, T-12 claims Portal and the chat turn, reopens policy P-1001, refills the approved fields, confirms the quote is unchanged, submits, and reads back confirmation E-5521.
7. T-13 can now run. Comms drafts the email with E-5521, the approver edits one line (revision 2) and approves revision 2, and Comms sends it. It shows in the chat and arrives in Mailpit. Lead adds a CRM note (an append-only write, automatic by policy) and closes the case with its receipt: four systems, two approvals, a few minutes.
8. The approver approves Lee's claim filing. T-21 resumes, files the claim and reads back the claim number, and Comms texts it to Lee after approval. It arrives on the customer's phone.
9. The presenter clicks **+**, starts a group chat with Intake and Comms ("find the policies renewing next month and draft reminders") and writes without an @mention. Lead isn't in this group, so the routing call gives it to Intake, which hands the drafting to Comms.
10. Bring your own agent: an admin adds the sample outside agent by URL. It passes the AG-UI check, gets its own chat in the sidebar and can join a group chat, and its calls to OpsDeck tools get the same approval cards.
11. The audit log shows the whole chain: who asked, which agent, each task, handoff and tool, its inputs and outputs, every draft revision, and who approved it and when.

---

## 9. Delivery: shared contracts, owners and milestones

Two coding agents build OpsDeck in parallel, with Roshan as integration owner. Parallel work only holds together if the shared contracts are agreed first and change in one place.

### Shared contracts, agreed before feature work
`packages/shared` holds zod schemas, state machines and JSON fixtures for:
- **Messages and cases:** inbound message, case, chat, message direction and the delivery rules.
- **Tasks and leases:** task states and transitions, wait reasons, agent slots, chat turns, and the four commands (status, new work, change, cancel).
- **Approvals:** approval, revision, decision (revision number plus hash) and invalidation reasons.
- **Tool calls:** tool definition with risk class and write protection, tool result, journal states and reconciliation outcomes.
- **Run events and receipts:** the event stream the UI renders, and how a receipt adds up.

Both sides test against the same fixtures. A contract change is its own pull request with no feature code. Either agent can propose one, the other reviews it, and Roshan approves and merges it. Nobody changes a shared schema inside a feature PR.

### Owners

| Work | Owner | Reviewer |
|---|---|---|
| Shared contracts (`packages/shared`) | Either agent proposes; Roshan merges | The other agent |
| Scheduler, tasks and leases, gateway, approvals and revisions, the journal and reconciliation, inbound dedup and case linking, recovery, concurrency and crash tests, model adapters, the AG-UI adapter and conformance check, the bake-off | Codex | Claude Code |
| Workspace UI and chat interactions, MCP connectors (including their idempotency keys and reconcile checks), the portal website and Playwright tools, voice UI, vertical seeds and scenarios, the reference outside agent, e2e tests | Claude Code | Codex |
| Integration, the demo, the README, and any consequential change | Roshan | Both agents |

A consequential change is anything that can cause an outside write, change who may approve, or alter recovery; it needs both agents' review and Roshan's approval. The reference outside agent and the conformance check have different authors on purpose, so neither can hide the other's mistakes.

### Keeping both tracks unblocked
- Claude Code builds the UI against a fixture server that replays run events from the contract fixtures, so it doesn't wait for the scheduler.
- Codex builds the scheduler and gateway against fake tools that follow the tool contract, then switches to Claude Code's real connectors for M1.
- Each agent works on its own branches (`codex/…`, `claude/…`) in small PRs that pass CI, and `CODEOWNERS` routes reviews by path.

### Milestones

| Milestone | Around day | Proves |
|---|---|---|
| **M0: contracts** | 1½ | Scaffold done, contracts and fixtures merged, both tracks started |
| **M1: safe resumption** | 9 | Two cases, one pending approval, another task running, an edited draft and a safe resumption, as an automated test in mock mode. Smith's submit (T-12) waits while Portal runs Lee's claim (T-21). After approval, T-12 resumes only once it reclaims Portal and the chat turn, then reopens the record, refills the approved fields and re-verifies the quote before submitting. A crash injected right after dispatch is reconciled with no second submission. Smith's email (T-13) is then edited into revision 2, an approval of stale revision 1 is rejected, and revision 2 is approved and sent. The chat UI shows it if it's ready. |
| **M2: full insurance flow** | 14 | Own chats and group chats, inbound dedup and case linking, Phone with a busy line, dependencies, cancellation, receipts from real counts, e2e green in CI |
| **M3: v0.1** | 18 | Three more verticals, the reference agent passing the AG-UI check, the bake-off table, the README and the 2-minute demo script |

M1 is the schedule check. If it lands more than two days late, the rest gets re-estimated before M2 starts.

---

## 10. Stages

Each stage ends with the app running and all tests passing. Commits stay small. Stages on different tracks run at the same time.

| # | Stage | Owner | Done when | Effort |
|---|---|---|---|---|
| 0 | **Scaffold** | Claude Code | Bun workspaces, Biome, tsconfig, Docker Compose with Postgres and Mailpit, CI running lint and typecheck, `CODEOWNERS` | ½ day |
| 1 | **Contracts (M0)** | Both; Roshan merges | The shared schemas, state machines and fixtures in section 9, with contract tests | 1 day |
| 2 | **Backend foundation** | Codex | Hono API with `/health`; Drizzle schema and migrations, including cases, inbound messages, tasks, leases, the journal and approval revisions; idempotent insurance seed; users and roles; PGlite test setup; embeddings spike resolved | 2 days |
| 3 | **MCP servers and portal** | Claude Code | CRM, email (SMTP to Mailpit), messaging (mock and Twilio transports) and documents servers with seed data; the portal website; Playwright portal tools with screenshots; idempotency keys and reconcile checks for every write tool; each server tested on its own | 4½ days |
| 4 | **Scheduler, loop and team** | Codex | Model adapters (OpenAI-compatible and mock); streaming loop with argument validation, error results and fallback model; five-agent teams with allowlists and handoff targets; tasks with slots, chat turns and leases; resumption from saved state; dependencies; status, new work, change and cancel; routing in groups; Phone lines and voicemail; run events over SSE; budgets; cost tracking; adapter tests on recorded provider streams | 5½ days |
| 5 | **Gateway, approvals and recovery** | Codex | Three-way policies with conditions, checked at proposal and again at execution; approvals with immutable revisions and stale rejection; role checks; the write journal and reconciliation; review and classification of tools from added servers; hash-chained audit; concurrency and crash-injection tests; the M1 test | 4 days |
| 6 | **Inbound, delivery and outside agents** | Codex | Dedup, case linking, the no-action rule and which-case questions; server-set message direction and delivery rules; the AG-UI adapter with one thread per task, and the conformance check | 2 days |
| 7 | **Frontend: the AI team in a messaging app** | Claude Code | Sidebar: Lead pinned at the top, Needs you, and every chat with its last message, unread marker and the agent's live status; clicking an agent opens its own chat. **+** starts a group chat (two to six agents plus teammates; rename; edit members). Chat view: bubbles, a NEW divider, @mentions, replies, handoffs, task cards with status and cancel, approval cards with revisions and stale warnings, result cards and the receipt; voice chat in an agent's own chat. Needs you also holds which-case and did-this-go-through questions. The agent's screen slides in while it browses or is on a call (browser, call, customer, activity). Agent profiles, with add an agent or an outside agent and its check results. Admin pages (audit log, connected tools with review and add by URL, branding); role switcher; the customer's phone with texts and browser voice calls | 6½ days |
| 8 | **Vertical templates** | Claude Code | Healthcare, legal and accounting seeds, labels, five-agent teams and mock scenarios, including the phone and text moments; dropdown swaps everything; the reference outside agent | 2½ days |
| 9 | **Tests, CI and bake-off** | Claude Code (e2e), Codex (bake-off) | Playwright end-to-end tests of the M1 slice and the insurance flow in mock mode: approvals work, the operator never leaves OpsDeck, and every email, text, call and portal step shows in its chat; GitHub Actions runs lint, typecheck, unit, concurrency and e2e tests (all in mock mode, so CI costs nothing); the bake-off picks the default model and measures the team's overhead against a single agent | 2 days |
| 10 | **README and demo** | Roshan, with both agents | 30-second pitch built on the before and after (seven tools, one screen), mermaid diagram, screenshots, "add an integration in 10 minutes" guide, decisions doc, LICENSE, NOTICE, 2-minute demo script | 1 day |

Integration and cross-review across the stages add about 1½ days.

**Effort:** about 33 agent-days, up from 25½. The execution contract adds about 7½: the scheduler and its leases, cancellation, draft revisions and execution-time checks, the journal and reconciliation, inbound linking, the AG-UI check, tool review, and coordination between two agents. **Calendar:** about 18 working days (3½ weeks), with Codex and Claude Code each carrying about 16 days in parallel, if the contracts hold. Moving voice (customer calls and voice chat with agents) to v0.2 would save about 2 days of effort, and leaving outside agents for later would save about 2.

### Definition of done for v0.1
- `docker compose up` brings up a seeded app at `http://localhost:3000` in a couple of minutes.
- It works with no key (mock mode) and with only `OPSDECK_LLM_API_KEY` set (an OpenRouter key).
- The insurance task completes end to end with approvals in both modes, with visible handoffs between agents, and the operator never leaves OpsDeck.
- The M1 test passes in CI: a waiting approval, another task running, an edited draft with a stale approval rejected, a safe resumption, and a crash after dispatch reconciled without a duplicate write.
- Clicking an agent opens its own chat, a new group chat works with two to six agents, and the sidebar shows several agents working at once during the demo.
- Status questions never interrupt work, and a cancel always names a task.
- A webhook retry or a "thanks" reply never creates a new case.
- Email, texts and a browser voice call all show in their chats, sent email also arrives in Mailpit, and a busy line offers voicemail.
- The reference outside agent passes the AG-UI check, and its calls to OpsDeck tools get approval cards like any other agent's.
- Each finished piece of work shows a receipt computed from real counts.
- The dropdown switches between all four verticals.
- The bake-off table is in the README, and the default model passed every run.
- Lint, typecheck, unit, concurrency and e2e tests are green in CI.

---

## 11. Risks

| Risk | Plan |
|---|---|
| Local embeddings may not run under Bun | Spike in Stage 2; fall back to full-text search plus embeddings precomputed at seed time |
| Playwright may misbehave under Bun | Run the portal server on Node; nothing else depends on it |
| The real model's runs vary between takes | Rehearse the demo; keep mock mode as a backup for recordings |
| Cheap models make more tool-calling mistakes | zod validation with error results that tell the model what to fix, short tool lists per agent, fixed portal scripts, step budget, optional fallback model. The bake-off measures each model's pass rate; mock mode covers recordings |
| A team of agents can use more tokens and lose context at handoffs | A written brief at each handoff and agents taking turns within a chat. The bake-off measures the team's overhead against a single agent, and roles that keep handing work back and forth get merged |
| Providers stream tool calls differently (finish reasons, argument chunks, usage) | One adapter, tested against recorded streams from several providers, so tests stay free and offline |
| Browser speech recognition varies by browser | Record the demo in Chrome; the customer's phone also accepts typing; real calls move to Twilio in v0.2 |
| Real US texting needs carrier registration (A2P 10DLC), which takes days to weeks | The demo uses the mock transport; register early only if real texts are needed |
| Provider data terms (matters for production, not the demo) | Demo data is fictional. For real insurer data: only providers that neither keep nor train on prompts (OpenRouter can filter providers by data policy), or an open-weight model self-hosted in the insurer's cloud. It's a config change, not a rewrite |
| OpsDeck holds copies of customer information | Chats, transcripts, document text, indexes and audit records hold copies. They stay in the client's own deployment, and a retention policy and deletion tooling come before any production use |
| A crash leaves a write's outcome unknown | The write journal and each tool's declared protection: idempotent tools resend with the same key, reconcilable tools are checked, and manual tools go to a person. Nothing is retried blindly |
| The Playwright image is large | Only the portal server uses the Playwright base image |
| We're guessing at what staff juggle today | The seven-tools list is an assumption. Before the demo, spend 20 minutes with one or two people who do the job (an agency coordinator, a clinic front desk) and use their words in the pitch |
| The screen gets busy with five agents and many chats | Agents answer only when picked (an @mention, a reply, Lead or the routing call), one-word agent statuses, Needs you pinned at the top, internal steps folded up by default, and messages to the customer styled differently from internal ones |
| Two agents change the same record at once | Within a chat agents take turns. Across chats, writes wait for approvals bound to exact revisions, and the CRM tools check the record's version before writing, so a stale write fails and the agent re-reads |
| An outside agent acts beyond our gateway | OpsDeck enforces approvals only for tools it executes. Outside agents must pass the AG-UI check, receive only the tools an admin granted, and start read-only, and approvals they raise themselves are labeled as enforced by them |
| The two coding agents drift apart | Contracts first, with one person merging contract changes; shared fixtures; path-based reviews; consequential changes reviewed by both agents; and M1 as the schedule check |
| Scope creep | v0.2 and later: real phone numbers and staff taking calls in OpsDeck, scheduled routines (such as checking portals so status changes arrive as chats), several agents working at once inside one chat, taking control of an agent's browser (for logins and 2FA), skills recorded from a demonstration, Slack and Teams channels, free-form browser writes, hosted browsers or cloud desktops, real sign-in and SSO, shared hosting for many client companies |
| IP hygiene | Everything written fresh; no employer material; third-party code credited in `NOTICE` |

---

## 12. Before Stage 0
- [ ] Start Docker Desktop
- [ ] Choose the personal GitHub account and sign `gh` in with it (`gh auth login`)
- [ ] Set up Codex and Claude Code on the repo: branch protection on `main`, `CODEOWNERS` matching section 9, and both agents reading this plan before the contracts are written
- [ ] By Stage 4 (optional): an OpenRouter account with a few dollars of credit. Development and the bake-off should cost a few dollars at most; mock mode needs no key
- [ ] Only if you want real texts in the demo: a Twilio account, with A2P 10DLC registration started early
- [ ] Anytime before the demo (optional): 20 minutes with someone who does the job, to check the seven-tools list and borrow their words for the pitch
