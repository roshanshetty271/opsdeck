import type { AddressInfo } from "node:net";

type FetchApp = { fetch: (req: Request) => Response | Promise<Response> };

/** Serve a fetch handler on Bun when available, otherwise Node (vitest runs on Node). Port 0 picks a free port. */
export async function serveApp(
  app: FetchApp,
  port = 0,
): Promise<{ url: string; close: () => Promise<void> }> {
  const bun = (
    globalThis as { Bun?: { serve: (o: unknown) => { port: number; stop: (force?: boolean) => void } } }
  ).Bun;
  if (bun) {
    const s = bun.serve({ port, fetch: app.fetch, idleTimeout: 120 });
    return { url: `http://localhost:${s.port}`, close: async () => s.stop(true) };
  }
  const { serve } = await import("@hono/node-server");
  return new Promise((resolve) => {
    const s = serve({ fetch: app.fetch, port }, (info: AddressInfo) =>
      resolve({
        url: `http://localhost:${info.port}`,
        close: () => new Promise<void>((r) => s.close(() => r())),
      }),
    );
  });
}
