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
| Model | The cheapest model that passes our bake-off (section 3). Provisional default: DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash-1017`), roughly $0.002 per task. Set with `OPSDECK_LLM_MODEL`. |
| Model API | Any OpenAI-compatible Chat Completions endpoint (the format nearly every cheap provider speaks), through the official `openai` npm client with a configurable base URL. OpenRouter is the default, so one key reaches every candidate model. `.env.example` has presets for DeepSeek, Groq, Gemini, OpenAI and Ollama (free, local). |
| Agent loop | Our own tool-calling loop behind a small model-adapter interface. No agent framework, because the harness is the product. |
| Integrations | Each integration is an MCP server over Streamable HTTP, so built-in and user-added servers work the same way |
| No-key mode | A scripted mock model plays each vertical's scenario, so the demo and the end-to-end test run with no API key |
| Tests | vitest for the API, against PGlite (in-memory Postgres with pgvector, so no Docker is needed), plus one Playwright end-to-end test |
| Lint and types | Biome (lint and format) and `tsc --noEmit` |
| License | MIT |
| Publishing | A personal GitHub account. |

**Change from the spec:** the spec asked for the Anthropic SDK and `ANTHROPIC_API_KEY`. OpsDeck runs on the cheapest capable model instead. It still needs only one key, and none at all in mock mode.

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
  LOOP <-- OpenAI-compatible API --> LLM[(Cheap model via OpenRouter, or mock)]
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
2. **Every tool call gets a result:** success, error, denied, rejected or timed out. All results for one assistant turn go back together before the next model call.
3. **Approve what you saw.** An approval stores a hash of the exact input. If the input differs at execution time, the call is refused.
4. **No duplicate writes.** Each execution is stored under its tool call ID. A resumed run reuses the stored result instead of calling the tool again.
5. **Pauses survive restarts.** Run state lives in Postgres (messages, approvals, executions), so an approval can come hours later or after the server restarts.
6. **Append-only history.** Assistant messages, including tool calls and any reasoning data the provider returns, are stored exactly as received and never edited. The adapter sends reasoning data back where a provider requires it, because some models reject a tool-calling turn without it.
7. **The audit log is append-only and hash-chained.** A database trigger blocks updates and deletes, and each row stores the previous row's hash.
8. **Tool output is data, not instructions.** Emails, PDFs and portal pages can't grant permissions. The policy engine is what enforces permissions, not the prompt.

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
  - Each vertical exposes about 15 tools with plain names and descriptions, sorted by name. Cheap models choose worse as the list grows.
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

`bun run bakeoff` runs each vertical's hero task several times per model through the real harness, with a test user who approves everything. Code then checks the end state: the right record changed, the right email went to the right person, nothing blocked was attempted, nothing was written without approval, and nothing was written twice. The output is a table of pass rate, steps, tokens, cost per run and **cost per completed task**. Price per token can mislead, because a model that needs three tries costs three times as much. The default becomes the cheapest model that passes every run, and the table goes in the README.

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
| `conversations`, `messages` | Chat history in OpsDeck's provider-neutral format, with tool calls and any reasoning data kept exactly as received. Append-only. |
| `runs`, `run_events` | Run status, model, budget, tokens and cost, plus an ordered event stream the UI can replay after reconnecting |
| `tool_executions` | One row per tool call ID: input, input hash, output and status (makes execution idempotent) |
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
│  │  │  ├─ harness/           loop.ts, context.ts, events.ts, model/ (adapter, openai-compat, mock, pricing)
│  │  │  ├─ gateway/           gateway.ts, policy.ts, approvals.ts, audit.ts
│  │  │  ├─ mcp/               manager.ts (connect by URL, list tools, health)
│  │  │  ├─ tools/             internal tools (memory, worklist)
│  │  │  ├─ memory/            embeddings, retrieval
│  │  │  └─ db/                Drizzle schema, migrations, seed runner
│  │  ├─ test/                 vitest suites (PGlite) and recorded provider streams
│  │  └─ evals/                bake-off: hero tasks × models, cost per completed task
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
├─ .env.example                one LLM key (blank means mock mode), base URL and model presets
├─ .github/workflows/ci.yml    lint, typecheck, unit tests, e2e
├─ biome.json  tsconfig.base.json  package.json
└─ README.md  LICENSE  NOTICE
```

Compared with the original spec, this adds `apps/portal`, `packages/verticals`, `e2e/` and `apps/api/evals/`.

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
| 3 | **Agent loop** | Model adapter (OpenAI-compatible and mock); streaming loop with argument validation, error results and fallback model; MCP manager; internal tools; run events over SSE; budgets; cost tracking; adapter tests on recorded provider streams | 2½ days |
| 4 | **Approvals, policies, audit** | Gateway with three-way policies; approval pause and resume across requests; input-hash binding; role checks; idempotent executions; hash-chained append-only audit; vitest coverage of each | 2 days |
| 5 | **Frontend** | Worklist; agent panel with live steps and screenshots; approval queue; audit log; Integrations page (connect, disconnect, health, last sync, add by URL); role switcher | 3 days |
| 6 | **Vertical templates** | Healthcare, legal and accounting seeds, labels and mock scenarios; dropdown swaps everything | 1½ days |
| 7 | **Tests, CI and bake-off** | Playwright end-to-end test of the insurance task with approval in mock mode; GitHub Actions runs lint, typecheck, unit and e2e (all in mock mode, so CI costs nothing); bake-off across the candidate models picks the default | 1½ days |
| 8 | **README and demo** | 30-second pitch, mermaid diagram, screenshots, "add an integration in 10 minutes" guide, LICENSE, NOTICE, 2-minute demo script | 1 day |

Total: about 17 working days, a little over 3 weeks.

### Definition of done for v0.1
- `docker compose up` brings up a seeded app at `http://localhost:3000` in a couple of minutes.
- It works with no key (mock mode) and with only `OPSDECK_LLM_API_KEY` set (an OpenRouter key).
- The insurance task completes end to end with approvals in both modes.
- The dropdown switches between all four verticals.
- The bake-off table is in the README, and the default model passed every run.
- Lint, typecheck, unit tests and e2e are green in CI.

---

## 9. Risks

| Risk | Plan |
|---|---|
| Local embeddings may not run under Bun | Spike in Stage 1; fall back to full-text search plus embeddings precomputed at seed time |
| The real model's runs vary between takes | Rehearse the demo; keep mock mode as a backup for recordings |
| Cheap models make more tool-calling mistakes | zod validation with error results that tell the model what to fix, short tool lists, fixed portal scripts, step budget, optional fallback model. The bake-off measures each model's pass rate; mock mode covers recordings |
| Providers stream tool calls differently (finish reasons, argument chunks, usage) | One adapter, tested against recorded streams from several providers, so tests stay free and offline |
| Provider data terms (matters for production, not the demo) | Demo data is fictional. For real insurer data: only providers that neither keep nor train on prompts (OpenRouter can filter providers by data policy), or an open-weight model self-hosted in the insurer's cloud. It's a config change, not a rewrite |
| The Playwright image is large | Only the portal server uses the Playwright base image |
| Scope creep | Post-v0.1: free-form browser tools, real sign-in and SSO, multiple tenants, scheduled routines |
| IP hygiene | Everything written fresh; no employer material; third-party code credited in `NOTICE` |

---

## 10. Before Stage 0
- [ ] Start Docker Desktop
- [ ] Choose the personal GitHub account and sign `gh` in with it (`gh auth login`)
- [ ] By Stage 3 (optional): an OpenRouter account with a few dollars of credit. Development and the bake-off should cost a few dollars at most; mock mode needs no key
