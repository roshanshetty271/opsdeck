# Why this, not that

Every major choice in OpsDeck, the alternatives we turned down, and what would change our mind. Prices were checked on 2026-11-30 and will drift.

## Short answers

**What's the point of OpsDeck?**
A team of AI agents on one screen, each doing a different job, for people who'd otherwise juggle seven tools. Staff at an agency or a clinic switch all day between the CRM, email, the phone, a texting app, a portal with no API, a document drive and a chat app to ask a supervisor. In OpsDeck, one agent reads what comes in, one works the portal, one answers the phone and one writes to customers, while staff watch and approve. Each agent has its own chat and group chats bring them together, the way OpenBot and Grok Bot work. For a founder, it shows that whatever they've built (a voice agent, an email agent, a portal bot) can reach their clients as one workspace, not one more tool to log into.

**Isn't that just a shared inbox, or RPA?**
A shared inbox brings the messages together, but staff still go to the CRM and the portal to do the work. RPA bots do the portal work, but out of sight, and nobody can step in until something breaks. OpsDeck puts the messages, the work in the other systems and the approvals in one place.

**It looks like OpenBot. Why not fork OpenBot?**
OpenBot's conversations and memory run on CopilotKit Intelligence, which is licensed separately: free on a laptop, a trial for evaluation, a paid license in production. We follow its interface, borrow MIT components where they fit, and own the backend, because the gateway, approvals and audit are what we're showing.

**Why build your own harness instead of using a framework?**
Because the harness is the product. Safety lives in the control flow: where a run pauses, what an approval is bound to, how a resumed run avoids sending the same email twice. In our loop that's a few hundred lines we can unit-test. A framework would hide exactly the part we want to show.

**Why cheap models? Isn't that risky?**
The model isn't what keeps OpsDeck safe. The gateway validates every call, policies are code, and every write waits for a person. A weak model can waste a step, but it can't send an email nobody approved. We choose the model by measured cost per completed task, not by price per token.

**Why several agents instead of one?**
Least privilege and smaller prompts. The agent that reads untrusted email can't send anything, and the one that sends can't touch the portal. Cheap models pick tools better from five options than from twenty. We don't just assert this: the bake-off runs every task both ways.

---

## Product

### 1. A team of AI agents in a messaging app
**Decision:** the workspace works like a messaging app, as OpenBot and Grok Bot do. Every agent has its own chat: click it in the sidebar and the chat opens. Group chats hold two to six agents plus staff; inbound work opens one automatically, and anyone can start one. Lead sits at the top of the sidebar like a chief of staff. While an agent works in a browser or on a call, its screen slides in beside the chat. If a step makes staff open another app, it's a bug, and the end-to-end test checks for it.
**Why:**
- *Different agents doing different work is the product.* Founders see a team splitting the job the way people would, and staff can tell at a glance who is doing what.
- *One screen.* Switching between tools is where time goes and where work gets dropped.
- *Nothing to learn.* Everyone knows how a messaging app works, and founders know this layout from AI-coworker products such as OpenBot and Grok Bot.

**Where we differ from Grok Bot:**
- *Approvals show in the group chat,* @mentioning whoever can approve, and also collect under Needs you. Grok Bot keeps approvals out of group chats, which suits one person's own bots. OpsDeck serves a team with roles, so the group sees what's waiting and who approved it.
- *Who answers a message without an @mention:* Lead decides when it's in the group; otherwise one cheap routing call picks the agent whose job fits. Asking every agent whether it should answer would cost a model call per agent per message.

**Alternatives considered:**
- *A helpdesk layout (inbox, case timeline, customer panel).* Our first draft. It's efficient, but it hides the agents behind a timeline, and showing them is the point.
- *One assistant in a chat.* It can't show a division of labor, and one agent holding every tool is harder to secure (decision 6).
- *A copilot inside each existing tool* (a sidebar in the CRM, a plugin in Outlook). Staff still switch tools, and each copilot sees only its own tool's data.
- *A shared inbox* (Front- or Zendesk-style). It brings the messages together, but the work still happens in the CRM and the portal.
- *Separate agent products per channel* (one for voice, one for email, a portal bot). Each is one more tool to watch, and none of them sees the whole case.
- *Replacing the client's CRM with an all-in-one system.* That's a data migration and a much bigger buying decision.

**Would change if:** the people who do this work tell us they think in queues, not agents. Then the chat list sorts by deadline and becomes the main view; the data model stays the same.

### 2. A layer over the client's systems, not a replacement
**Decision:** customer, policy and claim data stay in the client's systems. OpsDeck reads and writes through their APIs, or through the website when there's no API. It stores only its own records (chats, approvals, the audit log) and a search index.
**Why:** there's nothing to migrate and only one source of truth, and if OpsDeck is down the old tools still work. That makes it an easier yes for an insurer's IT and security teams.
**Alternatives considered:** *copying the client's data into our own database.* Reads would be faster and search richer, but there would be two sources of truth and a sync job that can go wrong.
**Known gap:** a change someone makes directly in the old system shows up on OpsDeck's next read, not instantly. Webhooks, or scheduled checks for systems without them, come later.

### 3. One deployment per client company
**Decision:** each client company gets its own OpsDeck (containers and database), branded with the founder's or the client's name, logo and color from settings.
**Why:** each client's data sits in its own database, which keeps security reviews simple, and a client can run OpsDeck in its own cloud. v0.1 also needs no tenant code.
**Alternatives considered:** *one shared deployment for every client,* with a workspace ID on every table enforced by Postgres row-level security. It's the right design at scale. Adding it now would touch every query for no demo benefit, and adding it to a young codebase with no customer data is a contained change.
**Would change if:** a founder runs OpsDeck for more than a handful of clients or wants self-serve sign-up.

---

## Harness

### 4. Our own codebase, not a forked agent console
**Decision:** written from scratch. CopilotKit's OpenBot (MIT) is the model for the interface (decision 1), and any code we borrow from its public repo keeps its notice in `NOTICE`.
**Why:** the gateway, approvals and audit are what we're showing, so we want to own every line, and the data model they need, from day one.
**Alternatives considered:**
- *Fork OpenBot.* Its conversations and memory run on CopilotKit Intelligence, which is licensed separately (free on a laptop, paid in production), so an MIT project built on it isn't free to run. It's also large (desktop, mobile and browser-extension apps, Kubernetes charts, many agent-framework adapters). We'd spend the first weeks removing the dependency, and the result would still read as someone else's product.
- *Fork OpenDots.* No longer maintained; it was folded into OpenBot.
- *Start from OpenManus.* A general agent framework in Python, with no operator console.

**Would change if:** we needed OpenBot's desktop or mobile apps. We'd borrow those pieces under MIT.

### 5. Our own agent loop, not an agent framework
**Decision:** a small tool-calling loop we wrote, behind a model-adapter interface.
**Why:** each harness rule (approvals bound to inputs, writes that can't repeat, pauses that survive restarts) is code we can test directly.
**Alternatives considered:**
- *LangGraph, Mastra or the OpenAI Agents SDK.* Each would speed up the first week, but we'd still build approvals, idempotent execution and the audit chain ourselves, on top of their loop and their upgrade cycle. Mastra is the closest fit for a TypeScript stack. The handoff idea comes from the OpenAI Agents SDK.
- *CrewAI or AutoGen.* Both are Python, which would split the codebase.

**Would change if:** runs had to last days, with timers and retries. Then a durable workflow engine (Temporal, Inngest) would go underneath the loop, rather than an agent framework on top.

### 6. A team of agents, each with its own chat, working in group chats
**Decision:** each vertical has five agents (lead, intake, portal, comms, phone), each with its own chat, who work with people in group chats. Handoffs are tool calls that go through the gateway. Each agent does one task at a time and queues the rest, and different agents work in parallel.
**Why:**
- *Least privilege.* Prompt injection in a customer email lands with Intake, which has no send tool.
- *Smaller prompts.* Each agent sees 4 to 8 tools and a short brief, which suits cheap models.
- *Visibility.* Staff see each agent's status in the sidebar and its work in the chat, can @mention any of them, and approve in place.
- *Parallel work.* Portal can file an endorsement while Phone takes a call, the way a team would.

**Alternatives considered:**
- *One agent with every tool.* Simpler, keeps all context in one place, and avoids the handoff losses described in Cognition's "Don't Build Multi-Agents". We take that seriously: handoffs carry a written brief, agents take turns within a chat, and the bake-off measures what the team costs against a single agent.
- *Agents chatting freely in a group.* Turn-taking becomes unpredictable and burns tokens. In OpsDeck an agent runs only when it's handed work, @mentioned, replied to, or picked by Lead or the routing call.
- *The A2A protocol for handoffs.* Our agents run in one process, and outside agents join over AG-UI (decision 15), which also routes their tool calls through our gateway. A2A is for agents handing whole tasks to each other across companies; we'd add it if a partner's agent needed to delegate to ours.
- *Many tasks per agent at once.* More throughput, but "working on six things" tells staff nothing, and Portal has one browser. For more throughput, add a second Portal agent.

**Would change if:** the team failed tasks that a single agent passes. Then we'd merge the roles that keep handing work back and forth, rather than drop the team, which is what keeps the agent reading email away from the send button.

### 7. One gateway for every action
**Decision:** every tool call, internal tools and handoffs included, goes through `gateway.call()`: allowlist, schema, policy, approval, execution, audit.
**Why:** one choke point is easy to reason about and test. A prompt can't grant permissions; only policy can.
**Alternatives considered:**
- *Rules in the prompt ("always ask before sending").* Models, cheap ones especially, don't follow them reliably, and text in an email or a web page can override them.
- *Approval checks inside each integration.* Rules end up duplicated and inconsistent, and a new integration starts with none.

### 8. Approvals bound to inputs, writes that can't repeat, pauses that survive restarts
**Decision:** an approval stores a hash of the exact input. An approver may edit an email or text before approving, and the approval then binds to the edited version. Each execution is stored under its tool call ID. Run state lives in Postgres.
**Why:** what runs is exactly what was approved. A retry or restart reuses the stored result instead of sending twice. An approval can arrive hours later.
**Alternatives considered:** *in-memory approvals.* They vanish on restart and don't work with more than one API instance.

### 9. A small policy engine of our own
**Decision:** three modes (auto, approve, block) plus conditions on inputs and looked-up data, such as an amount limit, consent on file, quiet hours or the approver's minimum role.
**Why:** it covers the demo, a founder can read the rules on one screen, and it's easy to test.
**Alternatives considered:** *OPA or Cedar.* More power than v0.1 needs. The evaluator sits behind a small interface, so Cedar or OPA can replace it once tenants need their own rules.

### 10. A hash-chained, append-only audit log in Postgres
**Decision:** a database trigger blocks updates and deletes, and each row stores the previous row's hash.
**Why:** tamper-evident, queryable, and written in the same transaction as the action it records.
**Alternatives considered:** *a separate audit service or ledger database.* More moving parts than a demo needs.
**Known gap:** someone with database-admin rights could rebuild the chain. In production we'd also ship rows to write-once storage, such as S3 Object Lock.

---

## Models

### 11. The cheapest capable model, through any OpenAI-compatible API
**Decision:** OpenRouter by default, so one key reaches every candidate. DeepSeek, Groq, Gemini, OpenAI, vLLM or Ollama work by changing the base URL. Provisional default: DeepSeek V4.1 Flash, at about $0.002 per task.
**Why:** the harness provides the safety, so the model only needs to make reasonable tool calls. Founders care about cost per task.
**Alternatives considered:**
- *A frontier model by default.* One to two orders of magnitude more per task, for safety we already get from the harness. Anyone can still point OpsDeck at one.
- *Vercel AI SDK or LiteLLM as the provider layer.* The AI SDK is good, but it sits between us and the stream details the loop depends on, and its message format has changed between major versions. LiteLLM is a Python proxy, so one more service to run. The Chat Completions format already reaches nearly every provider, so one adapter is enough.

**Would change if:** a provider-specific feature, such as native caching controls, became worth a second adapter.

### 12. The default model is chosen by a bake-off
**Decision:** `bun run bakeoff` runs each vertical's task several times per model, checks the end state in code, and reports pass rate, steps, tokens and cost per completed task.
**Why:** price per token misleads. A cheap model that needs three tries, or fails one run in five, can cost more than a pricier one that finishes first time.
**Alternatives considered:** *public leaderboards.* They don't use our tools, policies or portal.

### 13. A mock model for demos and CI
**Decision:** a scripted model that streams the same events as a real one.
**Why:** demos and CI run free, offline and identically every time. The end-to-end test checks the harness, not how a model happened to behave that day.
**Alternatives considered:** *recorded responses only.* We use recorded streams for the adapter tests, but a script per vertical keeps the demo working when prompts change.

---

## Integrations, outside agents and browser

### 14. Integrations are MCP servers over Streamable HTTP
**Decision:** every integration, built-in or added by a customer, is an MCP server reached over HTTP.
**Why:** one way to add tools. "Add a server by URL" works, and servers can be written in any language and run as their own containers.
**Alternatives considered:**
- *Plain function tools in the API.* Every new integration would mean changing and redeploying the API, and customers couldn't bring their own.
- *Generating tools from OpenAPI specs.* Fine for REST APIs, but not for a browser or a mailbox, and MCP is what the agent ecosystem now ships.
- *MCP over stdio.* It ties each server to the API's process, which rules out separate containers and add-by-URL.

### 15. Outside agents join the team over AG-UI
**Decision:** any agent that speaks AG-UI, the open protocol between agents and user interfaces, can join a team. An admin adds its endpoint and picks which OpsDeck tools it may use, and it gets its own chat in the sidebar like any other agent. OpsDeck passes it only those tools, so every call it makes to them comes back through the gateway.
**Why:** founders already have agents, and AG-UI lets them bring those agents without a rewrite. It has integrations for most agent frameworks (LangChain, Mastra, Google ADK, CrewAI, Pydantic AI and others), and it's how OpenBot connects outside agents. To our loop, an outside agent looks like one more model adapter: it streams text and tool calls, and we run the tools.
**Alternatives considered:**
- *A2A.* It hands whole tasks between agents, but the tool calls then happen on the other side, where our gateway can't see them.
- *A custom webhook per partner.* Every integration would be a one-off.

**Known gap:** whatever the outside agent does with its own tools, on its own side, is outside our control. Outside agents start with read-only OpsDeck tools until an admin grants more.

### 16. Fixed Playwright scripts on a local browser
**Decision:** the portal server drives a local Chromium with one fixed script per portal action. Nothing needs a key.
**Why:**
- Deterministic and fast, so live demos don't flake.
- Approvals mean something: "submit endorsement: VIN …, new premium $…" rather than "click element 42".
- Free, and testable in CI.

**Alternatives considered:**
- *A browser agent (Browser Use, Skyvern, Stagehand's agent mode, computer-use models).* Slower, more expensive per step and less reliable, especially on cheap models, and free-form clicks are hard to approve meaningfully. Browser Use is Python-first, and Skyvern's AGPL license doesn't fit an MIT project.
- *Hosted browsers (Browserbase, Steel, Browserless).* They change where the browser runs, not what it does, and they need keys and cost money. When we need scale or one isolated browser per customer, Playwright connects to them over CDP with a URL change.
- *Cloud desktops (Orgo).* Orgo rents whole virtual computers by the hour. That's worth it when the legacy system is a desktop app (a green-screen terminal, Citrix, a Java client) rather than a website.

**Would change if:** portals changed often enough to break scripts. Then we'd add Stagehand-style steps that find elements by description. Microsoft's Playwright MCP server can already be attached by URL as a read-only research browser.
**Isn't this RPA?** The scripts are, on purpose: fixed steps are what make a live demo and an approval trustworthy. The difference is that an agent decides when to run them, a person approves the submit, and staff watch it happen on Portal's screen instead of in a back-office bot.

---

## Channels

### 17. Email over real SMTP, caught by Mailpit
**Decision:** `send_email` sends real SMTP, and the sent message shows in the chat. Locally, Mailpit catches it, standing in for the customer's inbox; staff never need to open it.
**Why:** the send path is real and needs no key. Production just points at another SMTP server.
**Alternatives considered:** *a pure mock.* Sending is where integrations break, so the demo should exercise it.

### 18. SMS through swappable transports
**Decision:** a mock transport (the customer's phone, a demo drawer in the UI) by default, and Twilio when keys are set. A text opens or joins a chat, just like email.
**Why:** the demo needs no account, and real texts are a configuration change.
**Alternatives considered:** *Telnyx.* Its list price for US texts is roughly half of Twilio's (about $0.004 against $0.0083 per segment, before carrier fees). We start with Twilio for its ecosystem and because we plan to use its voice product. A transport is small, so adding Telnyx later is cheap.
**Production note:** business texting from US local numbers needs A2P 10DLC registration, which takes days to weeks. Consent, quiet hours and opt-outs are enforced by policy, not by the prompt.

### 19. Voice is a transport around the same loop
**Decision:** speech becomes text, the harness works on text, and replies are spoken. v0.1 uses the browser's built-in speech recognition and synthesis. v0.2 adds real phone numbers through Twilio ConversationRelay, which handles speech-to-text, text-to-speech and interruptions and sends us text over a WebSocket (about $0.07 a minute plus call charges).
**Why:** one loop, one gateway and one audit trail for every channel, so approvals and policies work on calls just as they do in chat, and a call opens a chat just like an email. Staff can also voice chat with any agent from its own chat.
**Alternatives considered:**
- *Hosted voice-agent platforms (Vapi, Retell, Bland).* They run the conversation loop themselves, so our gateway would sit behind their tool webhooks, and they add a per-minute markup.
- *Speech-to-speech models (OpenAI Realtime, Gemini Live).* Lower latency, but more expensive, and their tool calls come from a different loop that we'd have to gate separately.
- *LiveKit Agents or Pipecat.* Owning the whole audio pipeline is cheapest at volume but the most work to run. LiveKit's Node SDK supports SIP telephony, so it's our upgrade path; Pipecat is Python.

**Design rule:** callers never wait on an approval. On a call, the agent only uses fast, auto-approved tools. Anything else is queued, and the caller gets a text once it's decided.
**Production note:** outbound AI-voice calls need prior consent under the TCPA (in 2024 the FCC confirmed that AI-generated voices count as artificial voices), and some states require every party's consent to record a call.

---

## Data

### 20. One Postgres, with pgvector
**Decision:** app data, run state, the audit log and vectors live in one Postgres.
**Why:** an approval, its execution and its audit row commit in one transaction, and there's one thing to back up.
**Alternatives considered:**
- *A vector database (Pinecone, Qdrant, Weaviate).* A second datastore and a consistency boundary, for a few thousand chunks.
- *SQLite.* No pgvector, weaker concurrency, and production would need a migration anyway.

### 21. Local embeddings
**Decision:** MiniLM (384 dimensions) through transformers.js, with Postgres full-text search as the fallback.
**Why:** no second key, no cost, and nothing leaves the machine. That's plenty for demo-scale search.
**Alternatives considered:** *an embeddings API.* Another key and another bill, for a quality gain nobody would notice at this scale.
**Would change if:** document sets grew large or needed multilingual search.

---

## Stack

### 22. Bun and Hono
**Decision:** Bun for the runtime, workspaces and scripts; Hono for HTTP.
**Why:** TypeScript runs directly, installs and startup are fast, and Hono is small, typed and built on web standards. One language runs from database to UI, with shared zod schemas.
**Alternatives considered:**
- *Node with Express or Fastify.* Both work, but the dev loop is slower, and Express has weak typing.
- *Python with FastAPI.* It would split the backend from the TypeScript UI and the shared schemas.

**Known risk:** Bun compatibility gaps. If Playwright misbehaves under Bun, the portal server runs on Node; nothing else depends on it.

### 23. React, Vite and shadcn/ui
**Why:** the console is a single-page app in front of a separate API, so there's no SEO or server rendering to gain. shadcn components are copied into the repo, so there's no UI library to be locked into. OpenBot's app also uses shadcn/ui, so the interface pieces we borrow from it fit.
**Alternatives considered:** *Next.js.* Server components and file-based routing add little here and blur the line between UI and API.

### 24. Server-Sent Events for live steps
**Why:** the stream only flows from server to browser. SSE runs over plain HTTP, reconnects by itself, and replays missed events from `run_events` using the last event ID.
**Alternatives considered:** *WebSockets.* Actions already go over REST, and WebSockets are harder to run behind proxies. Voice is the exception, because audio and text flow both ways.

### 25. Drizzle
**Why:** SQL-first, typed and light. It works with PGlite in tests, and pgvector queries read naturally.
**Alternatives considered:** *Prisma.* Its schema language and generated client add a layer between us and SQL, and vector queries end up as raw SQL anyway.

### 26. PGlite for unit tests
**Why:** real Postgres compiled to WebAssembly, pgvector included, running inside the test process. Tests exercise real SQL, including constraints and the audit trigger, with no Docker.
**Alternatives considered:** *mocks,* which can't test the trigger, and *Testcontainers,* which needs Docker and is slower. PGlite allows a single connection, so CI also runs the end-to-end test against real Postgres.

### 27. Biome
**Why:** one fast tool and one config for linting and formatting.
**Alternatives considered:** *ESLint with Prettier.* Two tools, more config, slower. ESLint's plugin ecosystem is larger, but we don't need it.

### 28. Docker Compose, not Kubernetes
**Why:** one command on a laptop is the requirement. Every service is already a container, so moving to a cluster later is packaging work, not a redesign.

### 29. MIT license
**Why:** founders can fork it and ship, and it's compatible with code borrowed from CopilotKit's MIT project.
**Alternatives considered:** *AGPL or a source-available license.* Either would put off the people we want using it. For the same reason, we avoid AGPL dependencies.

### 30. A role switcher instead of real sign-in
**Why:** the demo has to show operator and approver views in seconds. The server still checks roles on every approval.
**Would change if:** a real customer used it. Then proper sign-in and SSO come first.

### 31. Our own run events and audit log before an observability vendor
**Why:** the UI needs them anyway, and they can replay any run.
**Alternatives considered:** *Langfuse, LangSmith or OpenTelemetry from day one.* They'd duplicate data we already store. Emitting OpenTelemetry spans later lets any of them ingest it.
