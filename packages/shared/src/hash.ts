/**
 * Canonical JSON: object keys sorted at every level, no whitespace. The payload hash an
 * approval names is sha256(canonicalJson(payload)), so the same payload always hashes the
 * same way in the API, the web app and the tests.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortKeys(v);
    }
    return out;
  }
  return value;
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export const payloadHash = (payload: unknown) => sha256Hex(canonicalJson(payload));

/** Idempotency key for a journaled write: the task, the tool call and the approved revision's hash. */
export const idempotencyKey = (taskId: string, toolCallId: string, revisionHash: string | null) =>
  sha256Hex(`${taskId}:${toolCallId}:${revisionHash ?? "auto"}`).then((h) => `opsdeck-${h.slice(0, 32)}`);
