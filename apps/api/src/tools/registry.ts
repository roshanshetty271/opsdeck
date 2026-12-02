import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { META_IDEMPOTENCY_KEY, META_REPLY_TO, META_TASK_ID } from "@opsdeck/mcp-kit";
import type { ToolDefinition } from "@opsdeck/shared";
import { z } from "zod";

export interface CallMeta {
  idempotencyKey?: string;
  replyTo?: string;
  taskId?: string;
}

/** A clear answer from the tool. Transport failures throw instead: their outcome is unknown. */
export type ToolOutcome =
  | { ok: true; text: string; data: Record<string, unknown> }
  | { ok: false; text: string; code: string };

export interface ToolImpl {
  def: ToolDefinition;
  schema: z.ZodType;
  call(args: Record<string, unknown>, meta: CallMeta, ctx?: unknown): Promise<ToolOutcome>;
}

/** Every tool an agent can be given: MCP tools (built-in or added by URL) and OpsDeck's internal ones. */
export class ToolRegistry {
  private tools = new Map<string, ToolImpl>();

  register(impl: ToolImpl) {
    this.tools.set(impl.def.name, impl);
  }

  get(name: string) {
    return this.tools.get(name) ?? null;
  }

  all() {
    return [...this.tools.values()];
  }

  /** Connects an MCP server's tools. Schemas come from the server; trust comes from our policies. */
  async addMcp(serverId: string, client: Client) {
    const { tools } = await client.listTools();
    for (const t of tools) {
      const inputSchema = t.inputSchema as Record<string, unknown>;
      let schema: z.ZodType;
      try {
        schema = z.fromJSONSchema(inputSchema as never);
      } catch {
        schema = z.record(z.string(), z.unknown());
      }
      this.register({
        def: {
          name: t.name,
          server: serverId,
          description: t.description ?? "",
          inputSchema,
          declared: {
            readOnlyHint: t.annotations?.readOnlyHint,
            destructiveHint: t.annotations?.destructiveHint,
          },
        },
        schema,
        async call(args, meta) {
          const res = await client.callTool({
            name: t.name,
            arguments: args,
            _meta: {
              ...(meta.idempotencyKey ? { [META_IDEMPOTENCY_KEY]: meta.idempotencyKey } : {}),
              ...(meta.replyTo ? { [META_REPLY_TO]: meta.replyTo } : {}),
              ...(meta.taskId ? { [META_TASK_ID]: meta.taskId } : {}),
            },
          });
          const text = (res.content as { type: string; text?: string }[])
            .map((p) => (p.type === "text" ? p.text : ""))
            .join("\n");
          const data = (res.structuredContent ?? {}) as Record<string, unknown>;
          if (res.isError) return { ok: false, text, code: String(data.code ?? "tool_error") };
          return { ok: true, text, data };
        },
      });
    }
    return tools.length;
  }
}
