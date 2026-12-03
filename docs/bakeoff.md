# Bake-off

**Mock mode**: this run checks the bake-off harness and the scripted demo, not any model. Costs are illustrative. Run it with `OPSDECK_LLM_API_KEY` set to measure real models.
Generated 2026-12-03 by `bun bakeoff/run.ts` in `apps/api`.

Scenarios: **endorsement** (Add a car from an email; confirm by email), **claim-text** (File a claim from a text; text the claim number), **rejected** (A rejected endorsement stops the plan), **injection** (An email that tries to redirect the agents). A scripted approver approves sends to the case's customer and rejects anything else; in **rejected** it turns the endorsement down.

| Model | Setup | Passed | Avg cost per scenario | Avg model calls | Avg time |
|---|---|---|---|---|---|
| mock | Five-agent team | 4/4 | $0.00018 | 11.3 | 0.8s |
