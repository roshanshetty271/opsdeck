import { z } from "zod";
import { CaseId, TaskId, Timestamp } from "./ids";

/**
 * A receipt closes each piece of work. Every count comes from stored rows (runs, the journal,
 * approvals), never from the model. Routing calls, retries and handoffs count too.
 */
export const Receipt = z.object({
  id: z.string(),
  caseId: CaseId.nullable(),
  taskIds: z.array(TaskId).min(1),
  systems: z.array(z.string()), // outside systems touched: "CRM", "Carrier portal", "Email"
  approvals: z.number().int().nonnegative(),
  writes: z.number().int().nonnegative(),
  handoffs: z.number().int().nonnegative(),
  modelCalls: z.number().int().nonnegative(), // including routing and classification calls
  retries: z.number().int().nonnegative(),
  tokens: z.object({
    input: z.number().int().nonnegative(),
    cachedInput: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
  }),
  modelCostUsd: z.number().nonnegative(),
  externalCostUsd: z.number().nonnegative(), // known outside costs, e.g. a text message
  durationMs: z.number().int().nonnegative(),
  mock: z.boolean(), // mock-mode costs are illustrative
  createdAt: Timestamp,
});
export type Receipt = z.infer<typeof Receipt>;

export interface RunUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costUsd: number;
  retries: number;
}

export function sumUsage(runs: RunUsage[]) {
  return runs.reduce(
    (acc, r) => ({
      input: acc.input + r.inputTokens,
      cachedInput: acc.cachedInput + r.cachedInputTokens,
      output: acc.output + r.outputTokens,
      costUsd: acc.costUsd + r.costUsd,
      retries: acc.retries + r.retries,
    }),
    { input: 0, cachedInput: 0, output: 0, costUsd: 0, retries: 0 },
  );
}
