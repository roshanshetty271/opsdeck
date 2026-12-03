# OpsDeck

**An AI team on one screen.** Staff at an agency, a clinic or a firm switch all day between the CRM, email, the phone, a texting app, a portal with no API, a document drive and a chat app to ask a supervisor. In OpsDeck one agent reads what comes in, one works the portal in its own browser, one answers the phone and one writes to customers, while staff watch and approve, in chats like a messaging app.

Every action an agent takes goes through one gateway that checks policy, asks a person when it should, and writes a hash-chained audit trail. Safety lives in the harness, not the model, so the model can be the cheapest one that gets the work done.

![A case chat: Portal fills the carrier's form in its own browser, and the submission waits for an approver](docs/screenshots/case-approval.png)

## What's in v0.1

- **Five agents, each with one job and its own chat:** Lead plans and closes cases, Intake gathers facts, Portal works a legacy portal through a real browser, Comms writes to customers, Phone takes calls. Each new email, text or call opens a case with a group chat. Type `@` to pick an agent.
- **Approvals where the work is.** Sends, submissions and writes show as cards with exact fields, editable as new revisions; approving a stale revision is refused. Who may approve is checked on the server, and everything waiting collects under **Needs you**.
- **Real channels.** Email goes over SMTP (Mailpit catches it locally). Texts use a mock phone or Twilio. Calls run in the browser: the customer's phone talks to the Phone agent, and a busy line takes a voicemail. Callers never wait on an approval.
- **Durable work.** Tasks hold leases on their agent and chat, survive restarts, and wait on approvals, dependencies or teammates. Every write is journaled, and one with an unknown outcome is reconciled, never retried blindly.
- **Four industries.** Insurance, a primary care clinic, a law firm and a bookkeeping firm, each with its own team, data, portal and demo. An admin switches between them from the dropdown under the logo.
- **Bring your own tools and agents.** Add an MCP server by URL; its tools ask a person first until an admin reviews them. Add an agent built elsewhere over [AG-UI](https://docs.ag-ui.com); it must pass a conformance check, and its tool calls go through the same gateway.
- **Any model, cheap by default.** One OpenAI-compatible adapter (OpenRouter, DeepSeek, Groq, Gemini, OpenAI, Ollama). With no key, a scripted mock plays every demo for free.

![The Agents page: each agent's tools, who it can hand work to, and its instructions](docs/screenshots/agents.png)

## Run it

You need [Bun](https://bun.sh) 1.3 or later. No API key is needed.

```bash
bun install
bun run dev            # API on :3000, web app on http://localhost:5173
```

Data lives in PGlite on disk, so this runs without Docker. To use Postgres and see real email in Mailpit (http://localhost:8025):

```bash
cp .env.example .env   # set POSTGRES_PASSWORD (letters and digits)
bun run db:up          # Postgres and Mailpit, bound to localhost
```

Or run everything in containers with `docker compose up --build` and open http://localhost:3000.

To use a real model, set `OPSDECK_LLM_API_KEY` (an OpenRouter key by default) in `.env`. `.env.example` lists other providers.

## Try it in two minutes

[docs/demo.md](docs/demo.md) has the full script. The short version:

1. Open Lead's chat and press **Play the demo**: Jordan Smith's email about a new car arrives.
2. Open the case. Intake finds the policy, Portal fills the carrier's form in its own browser (its screen shows on the right), and the submission waits for approval.
3. You're signed in as Maya, an operator, so the card says you can't approve. Switch to Ana (approver) at the bottom left and approve. Portal reads back the confirmation number, Comms drafts the email, and you approve that too.
4. The case closes with a receipt: what was done, what was approved, and what it cost.
5. Open **Customer's phone**, pick Sam Lee, and call the agency. Say or type that someone backed into your car. Phone answers at once, hands the claim to Portal and Comms, and promises only a text.

## How it fits together

```mermaid
flowchart LR
  E[Email] --> I
  T[Texts] --> I
  C[Calls] --> I
  I[Ingest: dedupe, link to a case] --> S[Scheduler: tasks, leases, waits]
  S --> L[Agent loop]
  L <--> M[Model adapter or AG-UI agent]
  L --> G[Gateway: allowlist, policy, approvals, journal, audit]
  G --> MCP[MCP servers: CRM, email, SMS, documents, portal browser, servers added by URL]
  G --> A[Approval cards and Needs you]
  L --> UI[Chats over SSE]
```

- `apps/api`: the Hono API, scheduler, agent loop, gateway, channels, and a mock script per industry
- `apps/web`: the React workspace
- `apps/portal`: the fake legacy portal the Portal agent browses
- `packages/mcp-servers/*`: CRM, email, messaging, documents and portal servers, speaking real MCP
- `packages/verticals`: each industry's team, policies and fictional data
- `examples/outside-agent`, `examples/weather-mcp`: an AG-UI agent and an MCP server to add from the admin pages

[PLAN.md](PLAN.md) is the build plan, and [docs/decisions.md](docs/decisions.md) explains each choice and the alternatives.

## Add an integration in ten minutes

1. Run an MCP server that speaks Streamable HTTP, for example `bun run --filter @opsdeck/example-weather-mcp start`.
2. Sign in as Devon (admin), open **Connected tools**, and add `http://localhost:4200/mcp`.
3. Each tool arrives unreviewed, with a policy suggested from its annotations. Review it (what it can do, whether it runs on its own or asks first, who approves) and give it to an agent.

Until an admin reviews it, a tool never runs on its own. An outside agent joins the same way from **Agents → Add an outside agent**: see [examples/outside-agent](examples/outside-agent/README.md).

## Tests

```bash
bun run lint && bun run typecheck && bun run test   # unit, contract, concurrency, crash recovery
cd apps/e2e && bun run e2e                          # browser tests in mock mode
cd apps/api && bun run bakeoff                      # the model bake-off (below)
```

CI runs lint, typecheck, unit and browser tests in mock mode on every push, so it costs nothing.

## Choosing the model

The bake-off plays four insurance scenarios (an endorsement, a claim by text, a rejected change, a prompt injection) with each model, both as the five-agent team and as one agent holding every tool, and reports pass rate and cost per scenario. Results are in [docs/bakeoff.md](docs/bakeoff.md). The committed table is a mock-mode run that checks the harness; run it with a key to measure real models.

## Limits in v0.1

- Calls use the browser's speech recognition (Chrome and Edge; elsewhere you type). Real phone numbers through Twilio are planned for v0.2.
- The fake portal keeps submissions in memory, so they reset when the server restarts or the industry changes.
- Sign-in is a role switcher at the bottom left, not real authentication.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE). All names, numbers and records in the demo data are fictional.
