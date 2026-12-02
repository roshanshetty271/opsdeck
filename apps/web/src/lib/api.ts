let currentUser = (() => {
  try {
    return localStorage.getItem("opsdeck.user") ?? "u-maya";
  } catch {
    return "u-maya";
  }
})();

export const getUser = () => currentUser;
export function setUser(id: string) {
  currentUser = id;
  try {
    localStorage.setItem("opsdeck.user", id);
  } catch {
    // private mode: the choice lasts for this tab only
  }
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body.message ?? body.error ?? `HTTP ${status}`));
  }
}

export async function api<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { "content-type": "application/json", "x-opsdeck-user": currentUser },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}
