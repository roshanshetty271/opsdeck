# OpsDeck: build plan (v0.1)

**The point:** staff at an insurance agency, a clinic, a law firm or an accounting firm spend the day switching between tools: the CRM, email, the phone, a texting app, a portal with no API, a document drive, and a chat app to ask a supervisor. OpsDeck puts all of it on one screen. Every email, text and call lands in one inbox, a team of AI agents does the legwork in the other systems, and staff approve the steps that matter. Nobody opens another app.

**Who it's for:** founders and companies building AI for these businesses. Whatever they've built (a voice agent, an email agent, a portal bot, a document reader), OpsDeck shows it can reach their clients as one workspace instead of one more tool to log into. It's open source (MIT) and runs locally with one command.

Underneath, OpsDeck is an **agent harness** with a product on top. The model only proposes actions. OpsDeck checks each one, decides whether it is allowed, runs it or waits for approval, records it, and returns the result to the model.

The reasons behind each choice, and the alternatives we turned down, are in [docs/decisions.md](docs/decisions.md).

---

## 0. The product: one screen

**Who uses it:** the staff at a founder's client companies: a coordinator at an insurance agency, the front desk at a clinic, a paralegal, a bookkeeper. Today their work is spread across seven tools. In OpsDeck it all happens on one screen.

| What staff open today | Where it happens in OpsDeck |
|---|---|
| The CRM or agency management system | The customer panel shows the record beside every case; agents update it after approval |
| Outlook or Gmail | Email arrives in the inbox; Comms drafts the reply; staff approve it in the case |
| The phone | Calls ring in OpsDeck; Comms answers and the live transcript goes into the case (staff taking calls themselves comes in v0.2) |
| A texting app | Texts arrive in the same inbox and the same case timeline as email |
| A portal with no API (carrier, payer, court filing) | The Portal agent does the data entry; staff see each screen and approve the submit |
| A shared drive | Intake finds and reads the documents; they open in the customer panel |
| Slack or Teams, to ask a supervisor | @mention the supervisor in the case; the approval card is right there |

**The screen** has three panes that never change:

```text
+------------------+-----------------------------------+--------------------+
| INBOX            | CASE: Add 2024 CR-V to policy     | CUSTOMER           |
| all channels     |                                   |                    |
+------------------+-----------------------------------+--------------------+
| > email   Smith  | [email] Smith: "Bought a CR-V..." | J. Smith           |
|   call    Lee    | Lead: plan, over to @Intake       | Auto policy P-1001 |
|   text    Diaz   | Intake: policy + dec page found   | OK to text: yes    |
|   task    Okafor | Portal: [screen] premium +$14/mo  | Dec page.pdf       |
|                  | [Approve] submit endorsement      | Portal: open now   |
| Needs my         | [Approve] send email              | Past cases: 3      |
| approval: 2      |                                   |                    |
|                  | Reply: email | text | call        |                    |
+------------------+-----------------------------------+--------------------+
```

- **Inbox:** every email, text, call, form and task in one list, sorted by deadline. "Needs my approval" is a filter here, not a separate page.
- **Case:** one timeline per issue: the customer's messages on every channel, each agent's work (internal steps folded up), portal screenshots, staff notes and approval cards. What went to the customer looks different from internal notes. Staff reply by email, text or call from here.
- **Customer:** the CRM record, policy, documents, consent on file, past cases, and the portal page while an agent works in it.
- **Admin pages,** outside the daily flow: audit log, connected tools and their policies, branding.

**Product rules:**
1. **If a step makes staff open another app, it's a bug.** The end-to-end test checks this: the insurance flow completes without leaving OpsDeck, and every email, text, call and portal step shows in the case.
2. **A layer, not a replacement.** Customer, policy and claim data stay in the client's systems. OpsDeck reads and writes through their APIs, or through the website when there's no API, and keeps only its own records (cases, conversations, approvals, the audit log) plus a search index. There's nothing to migrate, and if OpsDeck is down the old tools still work.
3. **Every closed case shows a receipt:** time from arrival to done, the systems the agents worked in, what staff did, and the model cost. For example: four systems, two approvals, three minutes, under a cent. That's the number a founder remembers.

**For founders:** whatever they've already built (a voice agent, a document model, a rating engine, their own API) plugs in by URL as an MCP server and shows up in the same inbox and case, under the same policies and audit log. Each client company gets its own deployment, branded with the founder's or the client's name, logo and color.

**Demo props are the outside world.** The customer and the carrier don't use OpsDeck, so the demo plays them with labeled props: the customer's phone (a drawer where the presenter texts or calls in as the customer), the customer's email inbox (Mailpit) and the carrier's website, which staff only see through the Portal agent's screenshots.

---

## 1. Decisions

| Topic | Decision |
|---|---|
| Name | OpsDeck (working name; may change before launch) |
| Product | One screen for the client's staff: an inbox for every channel, one timeline per case, and the customer's details beside it. Agents work in the other systems and staff approve. See section 0. |
| Base | Written from scratch. CopilotKit's OpenBot (MIT) is a reference only. If we copy any of its code, its MIT notice goes in `NOTICE`. No code or files from any employer, ever. |
| Runtime | Bun 1.3, with Bun workspaces for the monorepo |
| API | Hono on Bun, REST plus Server-Sent Events for live steps |
| Web | React, Vite, Tailwind, shadcn/ui, TanStack Query |
| Database | Postgres 16 with pgvector (`pgvector/pgvector:pg16`), using Drizzle ORM and its migrations |
| Shared types | zod schemas in `packages/shared`, used by both the API and the web app |
| Model | The cheapest model that passes our bake-off (section 3). Provisional default: DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash-1017`), roughly $0.002 per task. Set with `OPSDECK_LLM_MODEL`. |
| Model API | Any OpenAI-compatible Chat Completions endpoint (the format nearly every cheap provider speaks), through the official `openai` npm client with a configurable base URL. OpenRouter is the default, so one key reaches every candidate model. `.env.example` has presets for DeepSeek, Groq, Gemini, OpenAI and Ollama (free, local). |
| Agent loop | Our own tool-calling loop behind a small model-adapter interface. No agent framework, because the harness is the product. |
| Agents | Each vertical has a team (lead, intake, portal, comms) that works in shared threads with people. Each agent has its own tool allowlist, and handoffs between agents go through the gateway. |
| Integrations | Each integration is an MCP server over Streamable HTTP, so built-in and user-added servers work the same way |
| Browser | A local Chromium driven by Playwright, with no key and no per-hour cost. Writes use fixed scripts. Hosted browsers and cloud desktops (Browserbase, Steel, Orgo) are a production option, not a dependency. |
| Messaging | Email goes out over real SMTP and shows in the case; locally, Mailpit catches it, standing in for the customer's inbox. SMS goes through a messaging server with a mock transport (the customer's phone, a demo drawer in the UI), or Twilio when keys are set. |
| Voice | Voice is a transport around the same loop. v0.1: calls in the browser using its built-in speech recognition and synthesis, with no key. v0.2: real phone numbers through Twilio ConversationRelay. |
| No-key mode | A scripted mock model plays each vertical's scenario, so the demo and the end-to-end test run with no API key |
| Tests | vitest for the API, against PGlite (in-memory Postgres with pgvector, so no Docker is needed), plus one Playwright end-to-end test |
| Lint and types | Biome (lint and format) and `tsc --noEmit` |
| License | MIT |
| Publishing | A personal GitHub account. |
| Hosting | One deployment (containers and database) per client company, branded from settings. Shared hosting for many clients comes later. |

**Changes from the spec:** the spec asked for the Anthropic SDK and `ANTHROPIC_API_KEY`. OpsDeck runs on the cheapest capable model instead. It still needs only one key, and none at all in mock mode. The agent chat panel becomes a case thread shared by staff and an agent team, the screen gains a customer panel and a receipt for each case, and the plan adds SMS and voice, which the spec didn't ask for.

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph WEB[apps/web: one screen for staff]
    IN[Inbox: every channel] --- CASE[Case timeline: messages, agents, approvals]
    CASE --- CUST[Customer panel: CRM, documents, portal view]
    ADM[Admin: audit log, connected tools, policies]
  end
  PHONE["Customer's phone, a demo prop"] -- texts + voice --> API
  WEB -- REST + SSE --> API
  subgraph API[apps/api: the harness]
    TEAM[Agent team + handoffs] --> LOOP[Agent loop]
    LOOP --> GW[Gateway]
    GW --> POL[Policies + roles]
    GW --> APR[Approval queue]
    GW --> AUD[Audit log]
    LOOP --> CTX[Context + memory]
  end
  LOOP <-- OpenAI-compatible API --> LLM[(Cheap model via OpenRouter, or mock)]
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
  -> is the tool on this agent's allowlist? (if not: error result, audited)
  -> validate input against the tool's zod schema (bad input returns an error result)
  -> look up the tool's policy and check its conditions (amount, consent on file, time of day):
       block   -> error result "blocked by policy", audited
       auto    -> execute now, audited
       approve -> save an approval, pause the run, audited
  -> person approves or rejects (the server checks their role)
  -> execute exactly what was approved (input hash must match), audited
  -> tool result back to the model -> next step
```

### Rules the harness never breaks
1. **The model never executes anything.** All tools, including our internal ones, run through `gateway.call()`.
2. **Every tool call gets a result:** success, error, denied, rejected or timed out. All results for one assistant turn go back together before the next model call.
3. **Approve what you saw.** An approval stores a hash of the exact input. If the input differs at execution time, the call is refused.
4. **No duplicate writes.** Each execution is stored under its tool call ID. A resumed run reuses the stored result instead of calling the tool again.
5. **Pauses survive restarts.** Run state lives in Postgres (messages, approvals, executions), so an approval can come hours later or after the server restarts.
6. **Append-only history.** Assistant messages, including tool calls and any reasoning data the provider returns, are stored exactly as received and never edited. The adapter sends reasoning data back where a provider requires it, because some models reject a tool-calling turn without it.
7. **The audit log is append-only and hash-chained.** A database trigger blocks updates and deletes, and each row stores the previous row's hash.
8. **Tool output is data, not instructions.** Emails, PDFs and portal pages can't grant permissions. The policy engine is what enforces permissions, not the prompt.
9. **Each agent gets only its own tools.** The gateway checks every call against the calling agent's allowlist, so a prompt can't borrow another agent's powers.

### Case threads: where staff and the agent team work together

Each case has one thread. It holds the customer's messages on every channel, and it's also the group chat where staff and a team of agents work the case. Every vertical uses the same four roles, with its own labels and prompts:

| Agent | Job | Tools |
|---|---|---|
| **Lead** | Reads the case, plans, hands off, keeps the inbox current | Inbox, memory, `handoff` |
| **Intake** | Gathers the facts | Reads from CRM, email and documents; memory |
| **Portal** | Works the legacy portal | Portal tools only |
| **Comms** | Talks to the customer | Email, SMS and calls |

- **Handoffs are tool calls.** `handoff(to, brief)` posts a visible message in the thread ("@Portal: add the 2024 CR-V, VIN …, to policy P-1001") and starts the next agent with that brief instead of the whole history, which keeps prompts small for cheap models. Because a handoff goes through the gateway, it's checked and audited like any other call.
- **Staff take part.** Staff can @mention an agent or a teammate, answer an agent's question or take over. Approval cards appear in the thread and @mention whoever can approve, so asking a supervisor doesn't need Slack or Teams.
- **Least privilege.** An instruction hidden in a customer's email reaches Intake, which can't send anything. Comms can send, but can't touch the portal.
- **One agent at a time per thread** in v0.1 keeps runs predictable. Parallel agents come later.
- **Measured, not assumed.** The bake-off runs every task with the team and with a single agent holding every tool, and reports pass rate and cost for both.

### Channels: browser, email, SMS, voice

- **Browser.** The portal server drives a local Chromium with fixed Playwright scripts. Writes are deterministic, and an approval shows exact form fields rather than "click element 42". Screenshots stream into the case, and the customer panel shows the page the agent is on. Microsoft's Playwright MCP server can be attached by URL as an optional read-only research browser. None of this needs a key.
- **Email.** `send_email` really sends over SMTP, and the sent message shows in the case timeline. Locally, Mailpit catches every message and stands in for the customer's inbox; staff never need to open it. In production, the SMTP settings point at any provider.
- **SMS.** Texts show in the same inbox and case timeline as email. The messaging server has two transports. `mock`, the default, delivers texts to the customer's phone, a demo drawer where the presenter replies as the customer. `twilio` sends real texts and receives replies through a webhook once keys are set.
- **Voice.** A call is a transport around the same loop: speech becomes text, the harness works on text, and replies are spoken. Calls show up in the inbox, and the live transcript streams into the case. In v0.1, calls run in the browser with its built-in speech recognition and synthesis, so the presenter can phone in as the customer from the customer's phone, or answer when an agent calls out. v0.2 adds real phone numbers through Twilio ConversationRelay, which handles speech and interruptions and exchanges text with us over a WebSocket, plus Twilio's browser calling SDK so staff can take calls themselves in OpsDeck.
- **Callers never wait on an approval.** On a call, the agent only uses fast, auto-approved tools. Anything that needs a person is queued, and the caller is told they'll get a text once it's decided.

---

## 3. Agent loop on cheap models

Cheap models make more tool-calling mistakes than frontier models: malformed arguments, the wrong tool, stopping early. OpsDeck doesn't depend on the model being careful. The gateway validates every call, policies are enforced in code, and every write waits for a person. A weak model can waste a step, but it can't send an email nobody approved. That's the pitch to founders: safety lives in the harness, so the model can be the cheapest one that gets the work done.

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
  - Volatile content goes last: time, work item and retrieved memory.
  - Usage comes from the last stream chunk. Cost uses OpenRouter's public price list, or per-token prices set in `.env` for other providers. Every run shows its tokens, cache hits and cost.

**Configuration (`.env`):**

```bash
OPSDECK_LLM_API_KEY=                # blank means mock mode
OPSDECK_LLM_BASE_URL=https://openrouter.ai/api/v1
OPSDECK_LLM_MODEL=deepseek/deepseek-v4.1-flash-1017
OPSDECK_LLM_FALLBACK_MODEL=         # optional: used after repeated bad tool calls or provider errors
```

### Bake-off: how the default model is chosen

`bun run bakeoff` runs each vertical's hero task several times per model through the real harness, once with a single agent holding every tool and once with the team, using a test user who approves everything. Code then checks the end state: the right record changed, the right email went to the right person, nothing blocked was attempted, nothing was written without approval, and nothing was written twice. The output is a table of pass rate, steps, tokens, cost per run and **cost per completed task**, for each model and each setup. Price per token can mislead, because a model that needs three tries costs three times as much. The default becomes the cheapest model and setup that passes every run, and the table goes in the README.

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

## 4. Integrations (MCP servers)

| Server | Tools (risk class, then default policy) |
|---|---|
| **CRM** | `search_customers`, `get_customer`, `list_open_items` (read, auto) · `add_note`, `update_customer` (write, approve) · `delete_customer` (destructive, block) |
| **Email** | `list_inbox`, `get_thread` (read, auto) · `draft_email` (internal draft, auto) · `send_email` (external, approve; sent over SMTP) |
| **Messaging** | `list_messages`, `get_conversation` (read, auto) · `send_sms` (external, approve; blocked without consent on file, during quiet hours, or after an opt-out) |
| **Documents** | `search_documents` (pgvector), `get_document` (OCR text), `list_customer_documents` (read, auto) |
| **Portal** (no API) | `portal_find_record`, `portal_open_record` (read, auto) · `portal_fill_form` (fills but doesn't submit, auto) · `portal_submit` (external, approve). Each step returns a screenshot that streams into the case. |
| **Internal** (not MCP) | `remember_customer_fact`, `recall_customer`, `search_past_cases`, `update_work_item`, `handoff` |
| **Playwright MCP** (optional: Microsoft's server, attached by URL) | `browser_navigate`, `browser_snapshot` (read, auto) · clicks and typing (approve) |

The portal tools are fixed Playwright scripts rather than free-form clicking, so they're fast and reliable on a live demo. Free-form browsing is limited to the optional Playwright MCP server, used as a read-only research tool.

**Policies with conditions:** a policy can depend on the tool's input or on looked-up data. For example, a claim under $600 with coverage confirmed can close automatically while larger ones need an approver, and a text needs consent on file and can't go out between 9pm and 8am in the recipient's time zone.

**Add a tool by URL:** the Connected tools page (admin) takes an MCP server URL, connects to it, lists its tools, and gives each one a default policy (reads auto, everything else approve). An admin can then change any policy. This is also how a founder brings in what they've already built: a voice agent, a document model or an internal API, wrapped as an MCP server, shows up in the same inbox and case under the same policies and audit log.

---

## 5. Data model (Postgres)

| Table | Purpose |
|---|---|
| `settings` | Active vertical, model settings and branding (product name, logo, color) |
| `users` | Seeded demo users with roles: `viewer`, `operator`, `approver`, `admin`. A role switcher stands in for login. |
| `agents` | Each vertical's team: role, prompt, tool allowlist and optional model override |
| `integrations` | Name, URL, enabled flag, health, last sync, tool count |
| `tool_policies` | Tool name, mode (`auto`, `approve`, `block`), conditions, and the minimum role allowed to approve |
| `work_items` | The inbox, one list for every channel: source, type (ticket, email, text, call, form, fax, task), customer, status, owner, SLA deadline, priority, payload |
| `threads`, `thread_participants`, `messages` | One thread per case. Participants are staff, agents and the customer. Every message has an author, a channel (email, text, call, portal, chat) and a direction (from the customer, to the customer, or internal). Messages use OpsDeck's provider-neutral format, with tool calls and any reasoning data kept exactly as received. Append-only. |
| `runs`, `run_events` | Run status, agent, parent run (the handoff chain), model, budget, tokens and cost, plus an ordered event stream the UI can replay after reconnecting |
| `tool_executions` | One row per tool call ID: input, input hash, output and status (makes execution idempotent) |
| `approvals` | Pending, approved, rejected or expired; who decided, when, why; the input hash |
| `audit_log` | Who (person or agent), what, which tool, inputs, outputs and decision, with timestamp and hash chain. Append-only. |
| `calls` | Channel (browser or phone), direction, other party, transcript, disclosures given, linked work item |
| `memories` | Per-customer facts and notes with embeddings |
| `documents`, `document_chunks` | Document OCR text and chunk embeddings for search |

**Embeddings:** computed locally (transformers.js running MiniLM, 384 dimensions), so no second API key is needed. This gets a spike in Stage 1. If it doesn't work under Bun, we fall back to Postgres full-text search, with embeddings precomputed at seed time.

---

## 6. File tree

```text
opsdeck/
├─ apps/
│  ├─ api/                     Bun + Hono: harness, gateway, REST + SSE
│  │  ├─ src/
│  │  │  ├─ index.ts           server entry
│  │  │  ├─ app.ts             Hono app, routes
│  │  │  ├─ routes/            runs, threads, approvals, inbox, audit, integrations, settings, webhooks
│  │  │  ├─ harness/           loop.ts, team.ts, context.ts, events.ts, model/ (adapter, openai-compat, mock, pricing)
│  │  │  ├─ gateway/           gateway.ts, policy.ts, approvals.ts, audit.ts
│  │  │  ├─ channels/          voice sessions, inbound texts and email
│  │  │  ├─ mcp/               manager.ts (connect by URL, list tools, health)
│  │  │  ├─ tools/             internal tools (memory, inbox, handoff)
│  │  │  ├─ memory/            embeddings, retrieval
│  │  │  └─ db/                Drizzle schema, migrations, seed runner
│  │  ├─ test/                 vitest suites (PGlite) and recorded provider streams
│  │  └─ evals/                bake-off: hero tasks × models, cost per completed task
│  ├─ web/                     React + Vite + Tailwind + shadcn
│  │  └─ src/                  pages/ (workspace, admin), components/ (Inbox, CaseTimeline,
│  │                           CustomerPanel, CaseReceipt, ApprovalCard, BrowserView,
│  │                           CustomerPhone, VoiceCall, VerticalSwitcher), lib/
│  └─ portal/                  the legacy portal website: server-rendered,
│                              deliberately dated, no API
├─ packages/
│  ├─ shared/                  zod schemas and types (events, approvals, policies, verticals)
│  ├─ mcp-servers/
│  │  ├─ kit/                  small helper used by the 10-minute integration guide
│  │  ├─ crm/  email/  messaging/  docs/  portal/
│  └─ verticals/               seed data, labels, agent teams and scenarios:
│                              insurance/ healthcare/ legal/ accounting/
├─ docs/
│  └─ decisions.md             why each choice was made, and what we turned down
├─ e2e/                        Playwright: the insurance task, with approvals, on one screen
├─ docker-compose.yml          postgres, api (also serves web), 5 MCP servers, portal, mailpit
├─ .env.example                one LLM key (blank means mock mode), model presets, optional Twilio keys
├─ .github/workflows/ci.yml    lint, typecheck, unit tests, e2e
├─ biome.json  tsconfig.base.json  package.json
└─ README.md  LICENSE  NOTICE
```

Compared with the original spec, this adds `apps/portal`, `packages/verticals`, `e2e/`, `apps/api/evals/` and `docs/`.

---

## 7. Vertical templates

A dropdown switches seed data, labels, integration names, agent names, example prompts and the scripted scenarios. All data is fictional.

| Vertical | "Customer" label | Legacy portal | Hero task | Phone or text moment |
|---|---|---|---|---|
| **Insurance agency** (built first) | Policyholder | Carrier portal | "Add the new vehicle from this email to the Smith policy and send the new premium" | A policyholder calls to report a fender-bender; the claim is filed after approval and the claim number goes out by text |
| Healthcare clinic | Patient | Payer portal | "Finish the prior auth for patient 1042" | The patient gets a text when the auth is approved |
| Law firm | Client | Court e-filing portal | "Open the new client intake: conflict check, engagement letter" | The agent calls the new client to confirm intake details |
| Accounting firm | Client | Bank / tax portal | "Chase unpaid invoices over 30 days" | Payment reminders by text, never during quiet hours |

### The insurance demo flow
Everything below happens on one screen. The presenter also plays the customer, using the customer's phone.
1. The inbox shows an email from a policyholder, "Bought a 2024 CR-V, please add it to my policy" (4-hour deadline), alongside a text and a call from other customers.
2. The coordinator opens it. Lead posts a plan in the case and hands off to Intake, which finds the policyholder in the CRM and pulls the declarations page. The customer panel fills in as it goes.
3. Lead hands off to Portal, which logs into the carrier portal. Each screen appears in the case as Portal fills in the endorsement and reads back the premium change.
4. Comms drafts the reply. Two approval cards appear in the case, @mentioning the approver: **submit endorsement** (showing the exact form fields) and **send email** (showing the exact text).
5. The coordinator switches to the Approver role and approves both. Portal submits, Comms sends (the email shows in the case as sent and arrives in Mailpit), and Lead adds a CRM note and closes the case. The receipt appears: four systems, two approvals, a few minutes, under a cent.
6. The same policyholder calls in from the customer's phone to report a fender-bender. A new case opens in the inbox with the live transcript. Comms takes the details, says the claim number will follow by text, and queues the claim for approval. Once the filing and the text are approved, the claim number arrives on the customer's phone, and the customer panel lists both cases.
7. The audit log shows the whole chain: who asked, which agent, each handoff and tool, its inputs and outputs, who approved it and when.

---

## 8. Stages

Each stage ends with the app running and all tests passing. Commits stay small.

| # | Stage | Done when | Estimate |
|---|---|---|---|
| 0 | **Scaffold** | This plan, Bun workspaces, Biome, tsconfig, Docker Compose with Postgres and Mailpit, CI running lint and typecheck | ½ day |
| 1 | **Backend foundation** | Hono API with `/health`, Drizzle schema and migrations (agents, threads and calls included), idempotent insurance seed, users and roles, PGlite test setup, embeddings spike resolved | 2 days |
| 2 | **MCP servers** | CRM, email (SMTP to Mailpit), messaging (mock and Twilio transports) and documents servers with seed data; the portal website; Playwright portal tools with screenshots; each server tested on its own | 4 days |
| 3 | **Agent loop and team** | Model adapter (OpenAI-compatible and mock); streaming loop with argument validation, error results and fallback model; agent teams with allowlists and handoffs; MCP manager; internal tools; run events over SSE; budgets; cost tracking; adapter tests on recorded provider streams | 3½ days |
| 4 | **Approvals, policies, audit** | Gateway with three-way policies and conditions (amounts, consent, quiet hours); approval pause and resume across requests; input-hash binding; role checks; idempotent executions; hash-chained append-only audit; vitest coverage of each | 2½ days |
| 5 | **Frontend: one screen** | The three-pane workspace: inbox for every channel with a needs-my-approval filter; case timeline with live steps, screenshots, @mentions, inline approvals and replies by email or text; customer panel; case receipt. Admin pages: audit log, connected tools (connect, disconnect, health, last sync, add by URL, policies), branding. Role switcher. The customer's phone with texts and browser voice calls | 5 days |
| 6 | **Vertical templates** | Healthcare, legal and accounting seeds, labels, agent teams and mock scenarios, including the phone and text moments; dropdown swaps everything | 2 days |
| 7 | **Tests, CI and bake-off** | Playwright end-to-end test of the insurance task in mock mode: approvals work, the operator never leaves OpsDeck, and every email, text, call and portal step shows in the case; GitHub Actions runs lint, typecheck, unit and e2e (all in mock mode, so CI costs nothing); bake-off across the candidate models, single agent versus team, picks the default | 2 days |
| 8 | **README and demo** | 30-second pitch built on the before and after (seven tools, one screen), mermaid diagram, screenshots, "add an integration in 10 minutes" guide, decisions doc, LICENSE, NOTICE, 2-minute demo script | 1 day |

Total: about 22½ working days, roughly 4½ weeks. Moving browser voice calls to v0.2 would save about 2 days.

### Definition of done for v0.1
- `docker compose up` brings up a seeded app at `http://localhost:3000` in a couple of minutes.
- It works with no key (mock mode) and with only `OPSDECK_LLM_API_KEY` set (an OpenRouter key).
- The insurance task completes end to end with approvals in both modes, with visible handoffs between agents, and the operator never leaves OpsDeck.
- Email, texts and a browser voice call all show in the case timeline, and sent email also arrives in Mailpit.
- Each closed case shows its receipt.
- The dropdown switches between all four verticals.
- The bake-off table is in the README, and the default model passed every run.
- Lint, typecheck, unit tests and e2e are green in CI.

---

## 9. Risks

| Risk | Plan |
|---|---|
| Local embeddings may not run under Bun | Spike in Stage 1; fall back to full-text search plus embeddings precomputed at seed time |
| Playwright may misbehave under Bun | Run the portal server on Node; nothing else depends on it |
| The real model's runs vary between takes | Rehearse the demo; keep mock mode as a backup for recordings |
| Cheap models make more tool-calling mistakes | zod validation with error results that tell the model what to fix, short tool lists per agent, fixed portal scripts, step budget, optional fallback model. The bake-off measures each model's pass rate; mock mode covers recordings |
| A team of agents can use more tokens and lose context at handoffs | A written brief at each handoff, one agent at a time, and the bake-off compares the team with a single agent. If the single agent wins, it becomes the default |
| Providers stream tool calls differently (finish reasons, argument chunks, usage) | One adapter, tested against recorded streams from several providers, so tests stay free and offline |
| Browser speech recognition varies by browser | Record the demo in Chrome; the customer's phone also accepts typing; real calls move to Twilio in v0.2 |
| Real US texting needs carrier registration (A2P 10DLC), which takes days to weeks | The demo uses the mock transport; register early only if real texts are needed |
| Provider data terms (matters for production, not the demo) | Demo data is fictional. For real insurer data: only providers that neither keep nor train on prompts (OpenRouter can filter providers by data policy), or an open-weight model self-hosted in the insurer's cloud. It's a config change, not a rewrite |
| The Playwright image is large | Only the portal server uses the Playwright base image |
| We're guessing at what staff juggle today | The seven-tools list is an assumption. Before the demo, spend 20 minutes with one or two people who do the job (an agency coordinator, a clinic front desk) and use their words in the pitch |
| One screen gets crowded as channels and agents grow | Three fixed panes, agents' internal steps folded up by default, and messages to the customer styled differently from internal ones |
| Scope creep | v0.2 and later: real phone numbers and staff taking calls in OpsDeck, scheduled routines (such as checking portals so status changes arrive in the inbox), parallel agents, Slack and Teams channels, free-form browser writes, hosted browsers or cloud desktops, real sign-in and SSO, shared hosting for many client companies |
| IP hygiene | Everything written fresh; no employer material; third-party code credited in `NOTICE` |

---

## 10. Before Stage 0
- [ ] Start Docker Desktop
- [ ] Choose the personal GitHub account and sign `gh` in with it (`gh auth login`)
- [ ] By Stage 3 (optional): an OpenRouter account with a few dollars of credit. Development and the bake-off should cost a few dollars at most; mock mode needs no key
- [ ] Only if you want real texts in the demo: a Twilio account, with A2P 10DLC registration started early
- [ ] Anytime before the demo (optional): 20 minutes with someone who does the job, to check the seven-tools list and borrow their words for the pitch
