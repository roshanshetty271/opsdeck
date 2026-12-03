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
The model isn't what keeps OpsDeck safe. The gateway validates every call, policies are code, and by default every write waits for a person; the only automatic write in the demo is an append-only CRM note. A weak model can waste a step, but it can't send an email nobody approved. We choose the model by measured cost per completed task, not by price per token.

**Why several agents instead of one?**
Least privilege and smaller prompts. The agent that reads untrusted email can't send anything, and the one that sends can't touch the portal. Cheap models pick tools better from five options than from twenty. We don't just assert this: the bake-off runs every task both ways.

**What happens when an approval comes back hours later?**
Nothing runs inside the approval itself. The task queues, waits until it can claim its agent and its chat's turn again, and rebuilds from saved state: Portal reopens the record and refills the approved fields rather than trusting whatever is on screen. The gateway then re-checks the approval revision, the policy against current data, the approver's role and expiry, journals the write and only then sends it. If something changed, such as the quote, it asks again (decisions 11 and 12).

**Who builds it, and how do you keep one author honest?**
One coding agent, Claude Code, builds it contracts first: shared schemas change in their own commits before any feature uses them. Adversarial tests are written before the code they test, and any change that can cause an outside write needs a person's review (decision 38).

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

### 2. Existing systems remain the source of truth
**Decision:** OpsDeck reads and writes through the client's systems, using their APIs or, where there's no API, their website, and never becomes the system of record. It does keep its own records (chats, call transcripts, document text and search indexes, approvals, the audit log), and those contain copies of customer information.
**Why:** there's nothing to migrate and only one source of truth, and if OpsDeck is down the old tools still work. That makes it an easier yes for an insurer's IT and security teams.
**Alternatives considered:** *copying the client's data into our own database.* Reads would be faster and search richer, but there would be two sources of truth and a sync job that can go wrong.
**Known gaps:** a change someone makes directly in the old system shows up on OpsDeck's next read, not instantly; webhooks, or scheduled checks for systems without them, come later. The copies OpsDeck keeps stay in the client's own deployment (decision 3) and need a retention policy and deletion tooling before production.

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
**Why:** each harness rule (approvals bound to revisions, journaled writes, leases, resumption from saved state) is code we can test directly.
**Alternatives considered:**
- *LangGraph, Mastra or the OpenAI Agents SDK.* Each would speed up the first week, but we'd still build approvals, the write journal and the audit chain ourselves, on top of their loop and their upgrade cycle. Mastra is the closest fit for a TypeScript stack. The handoff idea comes from the OpenAI Agents SDK.
- *CrewAI or AutoGen.* Both are Python, which would split the codebase.

**Would change if:** runs had to last days, with timers and retries. Then a durable workflow engine (Temporal, Inngest) would go underneath the loop, rather than an agent framework on top.

### 6. A team of agents, each with its own chat, working in group chats
**Decision:** each vertical has five agents (lead, intake, portal, comms, phone), each with its own chat, who work with people in group chats. Handoffs are tool calls that go through the gateway. Each agent has a capacity (one task at a time by default) and queues the rest, and different agents work in parallel. Each agent's allowlist also names whom it may hand work to.
**Why:**
- *Least privilege.* Prompt injection in a customer email lands with Intake, which has no send tool.
- *Smaller prompts.* Each agent sees 4 to 8 tools and a short brief, which suits cheap models.
- *Visibility.* Staff see each agent's status in the sidebar and its work in the chat, can @mention any of them, and approve in place.
- *Parallel work.* Portal can file an endorsement while Phone takes a call, the way a team would.

**Alternatives considered:**
- *One agent with every tool.* Simpler, keeps all context in one place, and avoids the handoff losses described in Cognition's "Don't Build Multi-Agents". We take that seriously: handoffs carry a written brief, agents take turns within a chat, and the bake-off measures what the team costs against a single agent.
- *Agents chatting freely in a group.* Turn-taking becomes unpredictable and burns tokens. In OpsDeck an agent runs only when it's handed work, @mentioned, replied to, or picked by Lead or the routing call.
- *The A2A protocol for handoffs.* Our agents run in one process, and outside agents join through the AG-UI contract (decision 21), which also routes their tool calls through our gateway. A2A is for agents handing whole tasks to each other across companies; we'd add it if a partner's agent needed to delegate to ours.
- *Many tasks per agent at once.* More throughput, but "working on six things" tells staff nothing. Instead each agent has a capacity: one by default, the number of browsers for Portal and the number of lines for Phone (decision 11).

**Would change if:** the team failed tasks that a single agent passes. Then we'd merge the roles that keep handing work back and forth, rather than drop the team, which is what keeps the agent reading email away from the send button.

### 7. One gateway for every action
**Decision:** every tool call, internal tools and handoffs included, goes through `gateway.call()`: allowlist (including each handoff's target), schema, policy, approval, execution-time checks, journal, audit.
**Why:** one choke point is easy to reason about and test. A prompt can't grant permissions; only policy can.
**Alternatives considered:**
- *Rules in the prompt ("always ask before sending").* Models, cheap ones especially, don't follow them reliably, and text in an email or a web page can override them.
- *Approval checks inside each integration.* Rules end up duplicated and inconsistent, and a new integration starts with none.

### 8. Run state lives in Postgres, so pauses survive restarts
**Decision:** tasks, leases, approvals and their revisions, and the write journal all live in Postgres.
**Why:** a decision can arrive hours later or after a restart, and every worker sees the same state. What that state means, and how work resumes from it, is set out in decisions 11 to 16.
**Alternatives considered:** *in-memory approvals and queues.* They vanish on restart and don't work with more than one API instance.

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

## Execution

### 11. A running task leases its agent's slot and its chat's turn
**Decision:** every unit of work is a task with a stable ID. A running task holds two leases, claimed together in one transaction: a slot on its agent (one by default, the number of browsers for Portal, the number of lines for Phone) and its chat's turn. Finishing, failing, cancellation and every kind of wait release both, and a handoff releases the parent before the child starts.
**Why:** Portal can move on to Lee's claim while Smith's approval waits, without two tasks ever driving its browser at once, and agents in one chat never talk over each other. Claiming both or neither rules out deadlock, and heartbeats mean a dead worker can't hold a lease forever.
**Alternatives considered:**
- *Holding the agent until the approval comes back.* Simple and safe, but one slow approver would idle Portal for hours.
- *In-process locks.* Lost on restart, and wrong with more than one API instance.
- *A durable workflow engine (Temporal, Inngest).* It brings timers and retries, but the leases and resumption rules would still be ours to define, so it's the upgrade path rather than the starting point.

### 12. Decisions queue work; execution re-checks everything
**Decision:** approving, rejecting or cancelling only records the decision and queues the task. When the task runs again, it rebuilds from saved state, so Portal reopens the record and refills the approved fields instead of trusting the screen. Just before dispatch, the gateway re-checks the approval revision, the payload hash, the policy against current data, the approver's role, expiry and cancellation.
**Why:** an approval request that executed directly could run while the agent was busy with another task, and hours can pass between proposal and approval: quiet hours begin, consent is withdrawn, the quote changes. Checking at execution makes an approval mean "this, under these conditions", not "this, whenever".
**Alternatives considered:** *executing inside the approval request.* Fewer moving parts, but it races with whatever the agent is doing and skips the re-checks.

### 13. Edited drafts are immutable revisions
**Decision:** each edit to a draft creates a new revision. Approving names a revision number and hash, an approval of a stale revision is rejected, execution uses exactly the approved revision, and the audit log keeps the original proposal and every edit.
**Why:** with a hash alone, one approver could approve version 1 while another saves version 2, and the approval could end up covering content nobody approved. Revisions make every approval unambiguous.
**Alternatives considered:**
- *No editing: reject and re-propose only.* Safe but slow, and staff would edit in another tool anyway.
- *Locking a draft while someone has it open.* Locks go stale when a tab closes, and a lock still doesn't record which content was approved.

### 14. A write journal with reconciliation, not "exactly once"
**Decision:** every write is journaled before dispatch with an idempotency key, and every write tool declares its protection: idempotent, reconcilable (with a check for evidence that the write happened) or manual. After a crash, unknown outcomes are settled before the task continues, and nothing is retried blindly.
**Why:** a crash between the outside system accepting a write and our recording it leaves the outcome unknown. Caching results by tool call ID can't cover that window, and resending could submit an endorsement twice. The honest options are an idempotency key, a check against the outside system, or a person.
**Alternatives considered:**
- *Caching results by tool call ID only.* It covers restarts after the result is recorded, not crashes before.
- *Always retrying.* Duplicates writes that aren't idempotent.
- *Never retrying.* Strands work that never actually happened.

### 15. Commands target task IDs
**Decision:** a message in an agent's own chat is a status question, new work, a change to a task, or a cancel. Status never interrupts, and new work queues without preempting. Changes and cancels name a task ID, picked from its card or asked for when unclear. Cancellation checks permission, invalidates the task's pending approvals, extends to children that haven't finished, and reconciles writes already dispatched instead of claiming they were undone.
**Why:** an agent juggles several tasks. While Smith's approval waits, Portal may be working on Lee's claim, so "stop" in the middle of a conversation about Smith is ambiguous, and guessing wrong would cancel the wrong customer's work.
**Alternatives considered:** *"stop" stops whatever is running.* Simple, and wrong exactly when it matters.

### 16. Inbound messages are deduplicated, then linked to a case
**Decision:** each inbound message is stored once, keyed on its channel and source ID. Email replies join their case through a case-tagged reply-to address and the thread headers; a text or call joins the customer's only open case; several open cases trigger a which-case question; messages like "thanks" attach to the latest case without starting work; anything else opens a new case. The customer is a contact on the case, not a chat member, and only messages created by an executed send tool are ever delivered.
**Why:** webhooks retry and customers reply "thanks". Without deduplication and linking, each would open a new case and start paid work. Without server-set direction, an internal note could reach a customer.
**Alternatives considered:** *a new case for every message.* Simple, but it floods the team and duplicates jobs.

---

## Models

### 17. The cheapest capable model, through any OpenAI-compatible API
**Decision:** OpenRouter by default, so one key reaches every candidate. DeepSeek, Groq, Gemini, OpenAI, vLLM or Ollama work by changing the base URL. Provisional default: DeepSeek V4.1 Flash, at about $0.002 per task.
**Why:** the harness provides the safety, so the model only needs to make reasonable tool calls. Founders care about cost per task.
**Alternatives considered:**
- *A frontier model by default.* One to two orders of magnitude more per task, for safety we already get from the harness. Anyone can still point OpsDeck at one.
- *Vercel AI SDK or LiteLLM as the provider layer.* The AI SDK is good, but it sits between us and the stream details the loop depends on, and its message format has changed between major versions. LiteLLM is a Python proxy, so one more service to run. The Chat Completions format already reaches nearly every provider, so one adapter is enough.

**Would change if:** a provider-specific feature, such as native caching controls, became worth a second adapter.

### 18. The default model is chosen by a bake-off
**Decision:** `bun run bakeoff` runs each vertical's task several times per model, checks the end state in code, and reports pass rate, steps, tokens and cost per completed task.
**Why:** price per token misleads. A cheap model that needs three tries, or fails one run in five, can cost more than a pricier one that finishes first time.
**Alternatives considered:** *public leaderboards.* They don't use our tools, policies or portal.

### 19. A mock model for demos and CI
**Decision:** a scripted model that streams the same events as a real one.
**Why:** demos and CI run free, offline and identically every time. The end-to-end test checks the harness, not how a model happened to behave that day.
**Alternatives considered:** *recorded responses only.* We use recorded streams for the adapter tests, but a script per vertical keeps the demo working when prompts change.

---

## Integrations, outside agents and browser

### 20. Integrations are MCP servers over Streamable HTTP
**Decision:** every integration, built-in or added by a customer, is an MCP server reached over HTTP.
**Why:** one way to add tools. "Add a server by URL" works, and servers can be written in any language and run as their own containers.
**Alternatives considered:**
- *Plain function tools in the API.* Every new integration would mean changing and redeploying the API, and customers couldn't bring their own.
- *Generating tools from OpenAPI specs.* Fine for REST APIs, but not for a browser or a mailbox, and MCP is what the agent ecosystem now ships.
- *MCP over stdio.* It ties each server to the API's process, which rules out separate containers and add-by-URL.

**Trust:** tools from a newly added server start as approve, whatever the server says about itself. MCP's read-only hints are shown to the admin but not trusted: an admin reviews and classifies each tool before a read can run automatically, and write tools default to manual protection (decision 14).

### 21. Outside agents join through a tested AG-UI contract
**Decision:** outside agents can join through OpsDeck's tested AG-UI integration contract. OpsDeck enforces approvals for tools it executes; actions performed by an external agent's own backend remain outside that enforcement. The contract requires that the agent accept the tools OpsDeck passes at run time, continue from tool results sent in a new run (including edited, rejected and blocked results), and work with one remote thread per OpsDeck task. When an admin adds an endpoint, a conformance check runs a short scripted task; an agent that fails gets chat only, and every outside agent starts with read-only tools.
**Why:** founders already have agents, and AG-UI is how OpenBot connects outside agents. But an AG-UI URL alone doesn't establish support for host-provided tools, edited approvals or durable continuation: capability discovery is optional, and a missing answer means unknown. AG-UI also blocks new input on a thread with an open interrupt, so an agent that moves on during an approval wait needs a separate thread per task. To our loop, a conforming agent looks like one more model adapter: it streams text and tool calls, and we run the tools.
**Alternatives considered:**
- *Trusting the endpoint's capability declaration.* It's optional and self-reported.
- *A2A.* It hands whole tasks between agents, but the tool calls then happen on the other side, where our gateway can't see them.
- *A custom webhook per partner.* Every integration would be a one-off.

**Known gap:** our reference agent passing the check proves the contract works, not that every framework is compatible. Each agent has to pass the check itself, and approvals an outside agent raises for its own actions are labeled as enforced by that agent.

### 22. Fixed Playwright scripts on a local browser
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

### 23. Email over real SMTP, caught by Mailpit
**Decision:** `send_email` sends real SMTP, and the sent message shows in the chat. Locally, Mailpit catches it, standing in for the customer's inbox; staff never need to open it.
**Why:** the send path is real and needs no key. Production just points at another SMTP server.
**Alternatives considered:** *a pure mock.* Sending is where integrations break, so the demo should exercise it.

### 24. SMS through swappable transports
**Decision:** a mock transport (the customer's phone, a demo drawer in the UI) by default, and Twilio when keys are set. A text opens or joins a chat, just like email.
**Why:** the demo needs no account, and real texts are a configuration change.
**Alternatives considered:** *Telnyx.* Its list price for US texts is roughly half of Twilio's (about $0.004 against $0.0083 per segment, before carrier fees). We start with Twilio for its ecosystem and because we plan to use its voice product. A transport is small, so adding Telnyx later is cheap.
**Production note:** business texting from US local numbers needs A2P 10DLC registration, which takes days to weeks. Consent, quiet hours and opt-outs are enforced by policy, not by the prompt.

### 25. Voice is a transport around the same loop
**Decision:** speech becomes text, the harness works on text, and replies are spoken. v0.1 uses the browser's built-in speech recognition and synthesis. v0.2 adds real phone numbers through Twilio ConversationRelay, which handles speech-to-text, text-to-speech and interruptions and sends us text over a WebSocket (about $0.07 a minute plus call charges).
**Why:** one loop, one gateway and one audit trail for every channel, so approvals and policies work on calls just as they do in chat, and a call opens a chat just like an email. Staff can also voice chat with any agent from its own chat.
**Alternatives considered:**
- *Hosted voice-agent platforms (Vapi, Retell, Bland).* They run the conversation loop themselves, so our gateway would sit behind their tool webhooks, and they add a per-minute markup.
- *Speech-to-speech models (OpenAI Realtime, Gemini Live).* Lower latency, but more expensive, and their tool calls come from a different loop that we'd have to gate separately.
- *LiveKit Agents or Pipecat.* Owning the whole audio pipeline is cheapest at volume but the most work to run. LiveKit's Node SDK supports SIP telephony, so it's our upgrade path; Pipecat is Python.

**Design rule:** callers never wait on an approval. On a call, Phone only uses fast, read-only tools. Anything else goes to another agent's queue, and the caller gets a text once it's decided. When every line is busy, the caller can leave a voicemail that opens or joins their case.
**Production note:** outbound AI-voice calls need prior consent under the TCPA (in 2024 the FCC confirmed that AI-generated voices count as artificial voices), and some states require every party's consent to record a call.

---

## Data

### 26. One Postgres, with pgvector
**Decision:** app data, run state, the audit log and vectors live in one Postgres.
**Why:** an approval, its journal entry and its audit row commit in one transaction, and there's one thing to back up.
**Alternatives considered:**
- *A vector database (Pinecone, Qdrant, Weaviate).* A second datastore and a consistency boundary, for a few thousand chunks.
- *SQLite.* No pgvector, weaker concurrency, and production would need a migration anyway.

### 27. Local embeddings
**Decision:** MiniLM (384 dimensions) through transformers.js, with Postgres full-text search as the fallback.
**Why:** no second key, no cost, and nothing leaves the machine. That's plenty for demo-scale search.
**Alternatives considered:** *an embeddings API.* Another key and another bill, for a quality gain nobody would notice at this scale.
**Would change if:** document sets grew large or needed multilingual search.

---

## Stack

### 28. Bun and Hono
**Decision:** Bun for the runtime, workspaces and scripts; Hono for HTTP.
**Why:** TypeScript runs directly, installs and startup are fast, and Hono is small, typed and built on web standards. One language runs from database to UI, with shared zod schemas.
**Alternatives considered:**
- *Node with Express or Fastify.* Both work, but the dev loop is slower, and Express has weak typing.
- *Python with FastAPI.* It would split the backend from the TypeScript UI and the shared schemas.

**Known risk:** Bun compatibility gaps. If Playwright misbehaves under Bun, the portal server runs on Node; nothing else depends on it.

### 29. React, Vite and shadcn/ui
**Why:** the console is a single-page app in front of a separate API, so there's no SEO or server rendering to gain. shadcn components are copied into the repo, so there's no UI library to be locked into. OpenBot's app also uses shadcn/ui, so the interface pieces we borrow from it fit.
**Alternatives considered:** *Next.js.* Server components and file-based routing add little here and blur the line between UI and API.

### 30. Server-Sent Events for live steps
**Why:** the stream only flows from server to browser. SSE runs over plain HTTP, reconnects by itself, and replays missed events from `run_events` using the last event ID.
**Alternatives considered:** *WebSockets.* Actions already go over REST, and WebSockets are harder to run behind proxies. Voice is the exception, because audio and text flow both ways.

### 31. Drizzle
**Why:** SQL-first, typed and light. It works with PGlite in tests, and pgvector queries read naturally.
**Alternatives considered:** *Prisma.* Its schema language and generated client add a layer between us and SQL, and vector queries end up as raw SQL anyway.

### 32. PGlite for unit tests
**Why:** real Postgres compiled to WebAssembly, pgvector included, running inside the test process. Tests exercise real SQL, including constraints and the audit trigger, with no Docker.
**Alternatives considered:** *mocks,* which can't test the trigger, and *Testcontainers,* which needs Docker and is slower. PGlite allows a single connection, so CI also runs the end-to-end test against real Postgres.

### 33. Biome
**Why:** one fast tool and one config for linting and formatting.
**Alternatives considered:** *ESLint with Prettier.* Two tools, more config, slower. ESLint's plugin ecosystem is larger, but we don't need it.

### 34. Docker Compose, not Kubernetes
**Why:** one command on a laptop is the requirement. Every service is already a container, so moving to a cluster later is packaging work, not a redesign.

### 35. MIT license
**Why:** founders can fork it and ship, and it's compatible with code borrowed from CopilotKit's MIT project.
**Alternatives considered:** *AGPL or a source-available license.* Either would put off the people we want using it. For the same reason, we avoid AGPL dependencies.

### 36. A role switcher instead of real sign-in
**Why:** the demo has to show operator and approver views in seconds. The server still checks roles on every approval.
**Would change if:** a real customer used it. Then proper sign-in and SSO come first.

### 37. Our own run events and audit log before an observability vendor
**Why:** the UI needs them anyway, and they can replay any run.
**Alternatives considered:** *Langfuse, LangSmith or OpenTelemetry from day one.* They'd duplicate data we already store. Emitting OpenTelemetry spans later lets any of them ingest it.

---

## Delivery

### 38. Contracts first, one coding agent, adversarial tests
**Decision:** Claude Code builds everything, with Roshan reviewing. The shared contracts in `packages/shared` come before feature work and change only in contract-only commits. A consequential change, meaning anything that can cause an outside write, change who may approve, or alter recovery, needs Roshan's review. The concurrency and crash-injection tests are written before the scheduler and journal, and the AG-UI conformance check is written from the spec before the reference agent.
**Why:** the first plan split the work between Codex (scheduler, gateway, recovery) and Claude Code (UI, connectors). Roshan moved it all to one agent on 2026-12-02 so work could start without waiting on a second setup. One author removes merge conflicts and two readings of the same rules, but loses the second reviewer, so tests written first take that role.
**Alternatives considered:**
- *Two coding agents in parallel.* Roughly half the calendar time, at the cost of coordination and contract churn. Still possible later: the contracts and path layout allow a split.
- *No contracts, just code.* Faster for a week, then the API, UI, servers and tests drift apart.

**Would change if:** M1 lands far behind schedule. Then splitting work out to a second agent comes back.

## Changes made while building

### 39. Keyword search in the Documents server, not embeddings, for v0.1
**Decision:** document search lives in the Documents MCP server, the system that owns the documents, and ranks with BM25 keyword scoring. OpsDeck's own database has no document tables.
**Why:** it needs no second model, download or key, it's deterministic in tests, and the demo's questions are keyword-shaped. Keeping search inside the server that owns the data matches "existing systems remain the source of truth".
**Would change if:** a vertical needs semantic search over long documents. Embeddings can replace the ranking function without changing the tools.

### 40. TypeScript 6, not 7
**Decision:** TypeScript 6.0 for type checking.
**Why:** TypeScript 7 is the native rewrite, and drizzle-kit and vitest still use TypeScript's JavaScript API. Revisit once the tooling supports 7.

### 41. PGlite on disk when there's no DATABASE_URL
**Decision:** the API uses Postgres when `DATABASE_URL` is set and otherwise PGlite stored under `apps/api/data/`, so `bun run dev` works without Docker. Tests use in-memory PGlite, and `OPSDECK_TEST_DATABASE_URL` runs them on real Postgres, where the parallel-claim test exercises real concurrent transactions.

### 42. Built-in MCP servers run in process by default
**Decision:** the five built-in servers speak real MCP over an in-memory transport inside the API process; each also serves Streamable HTTP for running separately. Servers added by URL always use HTTP.
**Why:** one process to start for development and the demo, with the same protocol and the same gateway checks as a remote server.

### 43. Reconcile checks are hidden tools named `reconcile_<tool>`
**Decision:** each reconcilable write tool's server also exposes `reconcile_<tool>`, which takes the idempotency key and reports found, or not found and whether that answer is authoritative. No agent's allowlist includes them; only the gateway calls them. The idempotency key and the case reply-to address travel in MCP request metadata.

### 44. Lead owns call cases; Phone's call is its child task
**Decision:** a call opens or joins the caller's case like a text does, but Lead stays the case owner. The call itself is a Phone task created as Lead's child, with Lead waiting on it. While the caller is on the line, Phone's replies are spoken (and count as reaching the customer), its handoffs run without putting the caller on hold, and between sentences its task waits for the caller. After the hang-up Phone waits for the work it handed off, sums it up, and Lead notes the call in the CRM and closes the case. A caller with several open cases joins the newest one, because a caller can't wait on a "which case?" question.
**Why:** PLAN section 3 had Phone own call cases, but Phone has no write tools (it can't add the CRM note or close a case), and giving it some would break "Phone can talk, but can't change a record". Lead already wraps up every other case.
**Restart:** live calls don't survive a restart. A Phone task still waiting on a call is told the call dropped and finishes like a hang-up.

### 45. A task whose outside writes all failed ends failed
**Decision:** when a task tried to change something outside OpsDeck (a send, a submit, a write) and none of those calls went through (blocked by policy, failed, timed out), the task ends `failed` with the reason, whatever its last words were. A task that got at least one write through, say an email after a blocked text, did its job another way and finishes normally.
**Why:** a text blocked by quiet hours left Comms `done` with the words "Not sent", so the agent that handed it the work told the team the customer had the claim number and Lead closed the case. Whether work happened is a fact in the tool results; it shouldn't depend on a cheap model reading its teammate's prose correctly (PLAN section 4: safety lives in the harness, not the model).

### 46. One database per vertical; switching restarts the system in process
**Decision:** each vertical keeps its own data: PGlite in `data/pglite` for insurance and `data/pglite-<id>` for the others, or with `DATABASE_URL`, the given database for insurance and a `<db>_<id>` database (created on first use) for the others. An admin switches from the dropdown under the product name; the server closes the running system (runner, portal site, browser, database) and starts the chosen vertical in the same process, holding new requests until it's up, then the page reloads. `OPSDECK_VERTICAL` picks the vertical at startup, and a switch lasts until the next restart.
**Why:** "the dropdown swaps everything" has to mean the team, customers, portal, documents and every case, approval and audit entry, without a clinic's patients turning up in an agency's sidebar. Separate databases make that true by construction, keep the schema free of a vertical column on every table, and keep each vertical's audit chain whole. Restarting in process reuses the normal boot path (seed, recovery, runner), so there's no second code path to keep correct.
**Alternatives considered:**
- *A `vertical` column on every table.* Every query would need the filter, and one missed filter leaks data between verticals.
- *One Postgres schema per vertical.* Same isolation, but Drizzle's migrations and our raw sequence calls assume the default schema.
- *A process per vertical behind a proxy.* More moving parts for a demo control.

**Would change if:** a real deployment served several businesses at once. Then it's tenancy: one deployment or database per customer, chosen at sign-in, not a dropdown.

### 47. One portal, themed per vertical
**Decision:** the fake portal keeps one set of pages and element IDs, and each vertical supplies a theme for its words: a carrier's first notice of loss, a health plan's prior authorization, a court's e-filing form, a state tax agency's penalty relief form. The portal tools keep their names (`portal_file_claim` files whichever form the vertical has), with descriptions and argument hints from the theme. The add-a-vehicle endorsement form exists only in insurance.
**Why:** one set of Playwright scripts, reconcile checks and tests covers every vertical, and the model still reads tool descriptions in its vertical's terms. Approval cards use the theme's words ("File prior authorization on MBR-2001").
**Alternatives considered:** *a separate portal app and MCP server per vertical.* Four times the browser scripts to keep deterministic, for the same demo moment.
**Would change if:** a vertical needed a form with a different shape. Then that vertical gets its own form and tool, behind the same gateway rules.
