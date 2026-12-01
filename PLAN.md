# OpsDeck: build plan (v0.1)

OpsDeck is an open-source operator console where a team of AI agents works across a business's tools from one screen. The agents read the CRM, the inbox, documents and a legacy portal that has no API. Every write waits for a person to approve it, and every action lands in an audit log. It is a demo for founders of vertical AI startups (insurance, healthcare, legal, accounting). It runs locally with one command.

Underneath, OpsDeck is an **agent harness** with a product on top. The model only proposes actions. OpsDeck checks each one, decides whether it is allowed, runs it or waits for approval, records it, and returns the result to the model.

---

## 1. Decisions

| Topic | Decision |
|---|---|
| Name | OpsDeck (working name; may change before launch) |
| Base | Written from scratch. CopilotKit's OpenBot (MIT) is a reference only. If we copy any of its code, its MIT notice goes in `NOTICE`. No code or files from any employer, ever. |
| Runtime | Bun 1.3, with Bun workspaces for the monorepo |
| API | Hono on Bun, REST plus Server-Sent Events for live steps |
| Web | React, Vite, Tailwind, shadcn/ui, TanStack Query |
| Database | Postgres 16 with pgvector (`pgvector/pgvector:pg16`), using Drizzle ORM and its migrations |
| Shared types | zod schemas in `packages/shared`, used by both the API and the web app |
| Model | `claude-opus-5-5`, set with `OPSDECK_MODEL`. Effort is set explicitly (`high`, or `OPSDECK_EFFORT`). Server-side refusal fallback is on. |
| Agent loop | Our own manual tool-use loop on the Messages API. We don't use Anthropic's Managed Agents, because the harness is the product. |
| Integrations | Each integration is an MCP server over Streamable HTTP, so built-in and user-added servers work the same way |
| No-key mode | A scripted mock model plays each vertical's scenario, so the demo and the end-to-end test run with no API key |
| Tests | vitest for the API, against PGlite (in-memory Postgres with pgvector, so no Docker is needed), plus one Playwright end-to-end test |
| Lint and types | Biome (lint and format) and `tsc --noEmit` |
| License | MIT |
| Publishing | A personal GitHub account. |

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph WEB[apps/web]
    WL[Worklist] --- AP[Agent panel]
    AQ[Approvals] --- AL[Audit log]
    IS[Integrations]
  end
  WEB -- REST + SSE --> API
  subgraph API[apps/api: the harness]
    LOOP[Agent loop] --> GW[Gateway]
    GW --> POL[Policies + roles]
    GW --> APR[Approval queue]
    GW --> AUD[Audit log]
    LOOP --> CTX[Context + memory]
  end
  LOOP <-- Messages API --> CLAUDE[(Claude, or mock)]
  GW -- MCP --> CRM[CRM server]
  GW -- MCP --> EM[Email server]
  GW -- MCP --> DOC[Documents server]
  GW -- MCP --> PS[Portal server]
  PS -- Playwright --> PORTAL[Legacy portal website]
  API --- PG[(Postgres + pgvector)]
```

### The one rule: every action goes through the gateway

```text
model proposes tool call
  -> validate input against the tool's zod schema (bad input returns an error result)
  -> look up the tool's policy:
       block   -> error result "blocked by policy", audited
       auto    -> execute now, audited
       approve -> save an approval, pause the run, audited
  -> person approves or rejects (the server checks their role)
  -> execute exactly what was approved (input hash must match), audited
  -> tool result back to the model -> next step
```

### Rules the harness never breaks
1. **The model never executes anything.** All tools, including our internal ones, run through `gateway.call()`.
2. **Every tool call gets a result:** success, error, denied, rejected or timed out. All results for one assistant turn go back in a single message.
3. **Approve what you saw.** An approval stores a hash of the exact input. If the input differs at execution time, the call is refused.
4. **No duplicate writes.** Each execution is stored under its `tool_use_id`. A resumed run reuses the stored result instead of calling the tool again.
5. **Pauses survive restarts.** Run state lives in Postgres (messages, approvals, executions), so an approval can come hours later or after the server restarts.
6. **Append-only history.** Assistant content blocks are stored and replayed exactly as received, which the model's preserved-thinking check requires.
7. **The audit log is append-only and hash-chained.** A database trigger blocks updates and deletes, and each row stores the previous row's hash.
8. **Tool output is data, not instructions.** Emails, PDFs and portal pages can't grant permissions. The policy engine is what enforces permissions, not the prompt.

---

## 3. Agent loop on the Claude API

- **Client:** `@anthropic-ai/sdk`, calling `client.beta.messages.stream(...)` with `betas: ["server-side-fallback-2026-07-01"]` and `fallbacks: "default"`.
- **Thinking:** adaptive. On Opus 5.5 it can't be turned off, so `output_config.effort` is the only control. We show the model's progress notes between tool calls in the step timeline (thinking display `"updates"`, a beta feature; `"summarized"` is the fallback).
- **Tools:**
  - Every tool is sent with `eager_input_streaming: true`, and we validate every parsed input with zod before running it.
  - `tool_choice` stays `auto`; forced tool use returns a 400 on this model.
  - Tools are sorted by name so the prompt stays cacheable.
- **Stop reasons:** check `refusal` and `max_tokens` before running any tool. `tool_use` triggers the gateway, `end_turn` finishes the run, and the step budget (25 by default) stops runaway runs.
- **Prompt caching:**
  - The system prompt (base rules plus the vertical's block) and the tool list are kept stable and cached.
  - Volatile content goes last: time, work item and retrieved memory.
  - We log `cache_read_input_tokens` for every run and show tokens and cost per run in the UI.
- **The mock model** implements the same interface: it streams events and returns a final message from a script for each vertical.

---

## 4. Integrations (MCP servers)

| Server | Tools (risk class, then default policy) |
|---|---|
| **CRM** | `search_customers`, `get_customer`, `list_open_items` (read, auto) · `add_note`, `update_customer` (write, approve) · `delete_customer` (destructive, block) |
| **Email** | `list_inbox`, `get_thread` (read, auto) · `draft_email` (internal draft, auto) · `send_email` (external, approve) |
| **Documents** | `search_documents` (pgvector), `get_document` (OCR text), `list_customer_documents` (read, auto) |
| **Portal** (no API) | `portal_find_record`, `portal_open_record` (read, auto) · `portal_fill_form` (fills but doesn't submit, auto) · `portal_submit` (external, approve). Each step returns a screenshot that streams into the agent panel. |
| **Internal** (not MCP) | `remember_customer_fact`, `recall_customer`, `search_past_cases`, `update_work_item` |

The portal tools are fixed Playwright scripts rather than free-form clicking, so they're fast and reliable on a live demo. Free-form browser tools are a stretch goal.

**Add an integration by URL:** the Integrations page takes an MCP server URL, connects to it, lists its tools, and gives each one a default policy (reads auto, everything else approve). An admin can then change any policy.

---

## 5. Data model (Postgres)

| Table | Purpose |
|---|---|
| `settings` | Active vertical and model settings |
| `users` | Seeded demo users with roles: `viewer`, `operator`, `approver`, `admin`. A role switcher stands in for login. |
| `integrations` | Name, URL, enabled flag, health, last sync, tool count |
| `tool_policies` | Tool name, mode (`auto`, `approve`, `block`), and the minimum role allowed to approve |
| `work_items` | The unified worklist: source, type (ticket, email, form, fax, task), customer, status, owner, SLA deadline, priority, payload |
| `conversations`, `messages` | Chat history, with messages stored as exact Anthropic content blocks, append-only |
| `runs`, `run_events` | Run status and budget, plus an ordered event stream the UI can replay after reconnecting |
| `tool_executions` | One row per `tool_use_id`: input, input hash, output and status (makes execution idempotent) |
| `approvals` | Pending, approved, rejected or expired; who decided, when, why; the input hash |
| `audit_log` | Who, what, which tool, inputs, outputs and decision, with timestamp and hash chain. Append-only. |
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
│  │  │  ├─ routes/            runs, approvals, worklist, audit, integrations, settings
│  │  │  ├─ harness/           loop.ts, context.ts, model.ts, mock/, events.ts
│  │  │  ├─ gateway/           gateway.ts, policy.ts, approvals.ts, audit.ts
│  │  │  ├─ mcp/               manager.ts (connect by URL, list tools, health)
│  │  │  ├─ tools/             internal tools (memory, worklist)
│  │  │  ├─ memory/            embeddings, retrieval
│  │  │  └─ db/                Drizzle schema, migrations, seed runner
│  │  └─ test/                 vitest suites (PGlite)
│  ├─ web/                     React + Vite + Tailwind + shadcn
│  │  └─ src/                  pages/, components/ (AgentPanel, StepTimeline,
│  │                           ApprovalCard, BrowserView, VerticalSwitcher), lib/
│  └─ portal/                  the legacy portal website: server-rendered,
│                              deliberately dated, no API
├─ packages/
│  ├─ shared/                  zod schemas and types (events, approvals, policies, verticals)
│  ├─ mcp-servers/
│  │  ├─ kit/                  small helper used by the 10-minute integration guide
│  │  ├─ crm/  email/  docs/  portal/
│  └─ verticals/               seed data, labels and scenarios:
│                              insurance/ healthcare/ legal/ accounting/
├─ e2e/                        Playwright: "agent completes a task with approval"
├─ docker-compose.yml          postgres, api (also serves web), 4 MCP servers, portal
├─ .env.example                ANTHROPIC_API_KEY only (blank means mock mode)
├─ .github/workflows/ci.yml    lint, typecheck, unit tests, e2e
├─ biome.json  tsconfig.base.json  package.json
└─ README.md  LICENSE  NOTICE
```

Compared with the original spec, this adds `apps/portal`, `packages/verticals` and `e2e/`.

---

## 7. Vertical templates

A dropdown switches seed data, labels, integration names, example prompts and the scripted scenario. All data is fictional.

| Vertical | "Customer" label | Legacy portal | Hero task |
|---|---|---|---|
| **Insurance agency** (built first) | Policyholder | Carrier portal | "Add the new vehicle from this email to the Smith policy and send the new premium" |
| Healthcare clinic | Patient | Payer portal | "Finish the prior auth for patient 1042" |
| Law firm | Client | Court e-filing portal | "Open the new client intake: conflict check, engagement letter" |
| Accounting firm | Client | Bank / tax portal | "Chase unpaid invoices over 30 days" |

### The insurance demo flow
1. The worklist shows an email: "Bought a 2024 CR-V, please add it to my policy" (4-hour SLA).
2. The operator clicks **Work this**. The agent reads the email, finds the policyholder in the CRM, and pulls the declarations page from documents.
3. The agent logs into the carrier portal (screenshots stream into the panel), fills in the endorsement and reads back the premium change.
4. It drafts the reply to the client. Two approval cards appear: **submit endorsement** (showing the exact form fields) and **send email** (showing the exact text).
5. The operator switches to the Approver role and approves both. The agent submits, sends, adds a CRM note and marks the item done.
6. The audit log shows the whole chain: who asked, which agent, each tool, its inputs and outputs, who approved it and when.

---

## 8. Stages

Each stage ends with the app running and all tests passing. Commits stay small.

| # | Stage | Done when | Estimate |
|---|---|---|---|
| 0 | **Scaffold** | This plan, Bun workspaces, Biome, tsconfig, Docker Compose with Postgres, CI running lint and typecheck | ½ day |
| 1 | **Backend foundation** | Hono API with `/health`, Drizzle schema and migrations, idempotent insurance seed, users and roles, PGlite test setup, embeddings spike resolved | 1½ days |
| 2 | **MCP servers** | CRM, email and documents servers with seed data; the portal website; Playwright portal tools with screenshots; each server tested on its own | 3 days |
| 3 | **Agent loop** | Streaming manual loop with the mock and real model, MCP manager, internal tools, run events over SSE, budgets, refusal handling | 2 days |
| 4 | **Approvals, policies, audit** | Gateway with three-way policies; approval pause and resume across requests; input-hash binding; role checks; idempotent executions; hash-chained append-only audit; vitest coverage of each | 2 days |
| 5 | **Frontend** | Worklist; agent panel with live steps and screenshots; approval queue; audit log; Integrations page (connect, disconnect, health, last sync, add by URL); role switcher | 3 days |
| 6 | **Vertical templates** | Healthcare, legal and accounting seeds, labels and mock scenarios; dropdown swaps everything | 1½ days |
| 7 | **Tests and CI** | Playwright end-to-end test of the insurance task with approval in mock mode; GitHub Actions runs lint, typecheck, unit and e2e | 1 day |
| 8 | **README and demo** | 30-second pitch, mermaid diagram, screenshots, "add an integration in 10 minutes" guide, LICENSE, NOTICE, 2-minute demo script | 1 day |

Total: about 16 working days, so about 3 weeks.

### Definition of done for v0.1
- `docker compose up` brings up a seeded app at `http://localhost:3000` in a couple of minutes.
- It works with no key (mock mode) and with only `ANTHROPIC_API_KEY` set.
- The insurance task completes end to end with approvals in both modes.
- The dropdown switches between all four verticals.
- Lint, typecheck, unit tests and e2e are green in CI.

---

## 9. Risks

| Risk | Plan |
|---|---|
| Local embeddings may not run under Bun | Spike in Stage 1; fall back to full-text search plus embeddings precomputed at seed time |
| The real model's runs vary between takes | Rehearse the demo; keep mock mode as a backup for recordings |
| Cost and speed of Opus 5.5 per run | Show tokens and cost per run; switching models is one environment variable |
| The Playwright image is large | Only the portal server uses the Playwright base image |
| Scope creep | Post-v0.1: free-form browser tools, real sign-in and SSO, multiple tenants, scheduled routines |
| IP hygiene | Everything written fresh; no employer material; third-party code credited in `NOTICE` |

---

## 10. Before Stage 0
- [ ] Start Docker Desktop
- [ ] Choose the personal GitHub account and sign `gh` in with it (`gh auth login`)
- [ ] Confirm the model default (`claude-opus-5-5`); switching models is one environment variable
