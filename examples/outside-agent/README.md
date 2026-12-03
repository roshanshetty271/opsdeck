# Reference outside agent

A small agent built outside OpsDeck that joins it over [AG-UI](https://docs.ag-ui.com). It needs no
model key: it follows a few plain-language patterns deterministically, which is enough to prove the
contract OpsDeck relies on (see decision 21 in `docs/decisions.md`).

```bash
bun run --filter @opsdeck/example-outside-agent start   # http://localhost:4300/agent
```

Then, signed in as an admin in OpsDeck, open **Agents → Add an outside agent** and enter
`http://localhost:4300/agent`. OpsDeck runs its conformance check, and the agent joins with
read-only tools. Message it "Look up Jordan Smith and send them a check-in": it searches the CRM,
and once an admin grants it `send_email`, its email waits for a person's approval like any
other agent's.

What it shows:

- **Host tools at run time.** It calls only the tools OpsDeck passes in each run, and never runs
  them itself. OpsDeck executes them through its gateway, so policies, approvals and the audit
  log apply.
- **Continuation.** Each step is a new run on the same thread. It continues from the result OpsDeck
  sends, including edited, rejected and blocked results, and never retries a rejected call.
- **One thread per task.** State is kept per `threadId`, so a call waiting for approval on one task
  doesn't block another.

`GET /agent/capabilities` returns its AG-UI capabilities. Discovery is optional in AG-UI, so
OpsDeck treats a missing answer as unknown.
