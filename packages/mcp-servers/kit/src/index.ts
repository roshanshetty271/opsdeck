/**
 * A small helper for writing MCP servers the OpsDeck way. Used by the built-in servers and by
 * the "add an integration in 10 minutes" guide. Each tool declares its input with zod, and
 * receives OpsDeck's request metadata (the idempotency key for writes, the case reply-to tag).
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono } from "hono";
import type { z } from "zod";

export const META_IDEMPOTENCY_KEY = "opsdeck/idempotencyKey";
export const META_REPLY_TO = "opsdeck/replyTo";
export const META_TASK_ID = "opsdeck/taskId";

export interface ToolContext {
  idempotencyKey?: string;
  replyTo?: string;
  taskId?: string;
}

export interface ToolOutput {
  text: string;
  data?: Record<string, unknown>;
}

export class ToolError extends Error {
  constructor(
    message: string,
    readonly code = "tool_error",
  ) {
    super(message);
  }
}

export interface ToolSpec<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  input: Shape;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
  handler: (args: z.infer<z.ZodObject<Shape>>, ctx: ToolContext) => Promise<ToolOutput> | ToolOutput;
}

export const tool = <Shape extends z.ZodRawShape>(spec: ToolSpec<Shape>): ToolSpec =>
  spec as unknown as ToolSpec;

export interface ServerDef {
  name: string;
  version: string;
  tools: ToolSpec[];
}

export function buildMcpServer(def: ServerDef): McpServer {
  const server = new McpServer({ name: def.name, version: def.version });
  for (const t of def.tools) {
    server.registerTool(
      t.name,
      { description: t.description, inputSchema: t.input, annotations: t.annotations },
      async (args: Record<string, unknown>, extra: { _meta?: Record<string, unknown> }) => {
        const meta = extra._meta ?? {};
        const ctx: ToolContext = {
          idempotencyKey: meta[META_IDEMPOTENCY_KEY] as string | undefined,
          replyTo: meta[META_REPLY_TO] as string | undefined,
          taskId: meta[META_TASK_ID] as string | undefined,
        };
        try {
          const out = await t.handler(args as never, ctx);
          return { content: [{ type: "text" as const, text: out.text }], structuredContent: out.data ?? {} };
        } catch (err) {
          const e = err as Error & { code?: string };
          return {
            isError: true,
            content: [{ type: "text" as const, text: e.message }],
            structuredContent: { code: e.code ?? "tool_error" },
          };
        }
      },
    );
  }
  return server;
}

/** Stateless Streamable HTTP at /mcp: a fresh server and transport per request. */
export function mcpHttpApp(def: ServerDef, extend?: (app: Hono) => void): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.json({ ok: true, server: def.name, tools: def.tools.length }));
  app.all("/mcp", async (c) => {
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const server = buildMcpServer(def);
    await server.connect(transport);
    return transport.handleRequest(c.req.raw);
  });
  extend?.(app);
  return app;
}

/** Connect a client to a server in the same process. Real MCP protocol, no network. */
export async function connectInProcess(def: ServerDef): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = buildMcpServer(def);
  await server.connect(serverSide);
  const client = new Client({ name: "opsdeck", version: "0.1.0" });
  await client.connect(clientSide);
  return client;
}

/** Shared helpers for seeded, in-memory "outside systems". */
export const clone = <T>(v: T): T => structuredClone(v);
export const nowIso = () => new Date().toISOString();
