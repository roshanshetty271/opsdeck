import { describe, expect, it } from "vitest";
import { z } from "zod";
import { connectInProcess, META_IDEMPOTENCY_KEY, mcpHttpApp, ToolError, tool } from "../src";

const def = {
  name: "echo",
  version: "0.0.1",
  tools: [
    tool({
      name: "echo",
      description: "Echo text back",
      input: { text: z.string() },
      handler: ({ text }, ctx) => ({ text, data: { key: ctx.idempotencyKey ?? null } }),
    }),
    tool({
      name: "fail",
      description: "Always fails",
      input: {},
      handler: () => {
        throw new ToolError("nope", "bad");
      },
    }),
  ],
};

describe("mcp kit", () => {
  it("serves tools in process with metadata", async () => {
    const client = await connectInProcess(def);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["echo", "fail"]);
    const res = await client.callTool({
      name: "echo",
      arguments: { text: "hi" },
      _meta: { [META_IDEMPOTENCY_KEY]: "k1" },
    });
    expect(res.structuredContent).toEqual({ key: "k1" });
    const bad = await client.callTool({ name: "fail", arguments: {} });
    expect(bad.isError).toBe(true);
    expect(bad.structuredContent).toEqual({ code: "bad" });
  });

  it("rejects invalid input", async () => {
    const client = await connectInProcess(def);
    const res = await client.callTool({ name: "echo", arguments: { text: 5 } });
    expect(res.isError).toBe(true);
  });

  it("serves Streamable HTTP", async () => {
    const app = mcpHttpApp(def);
    const res = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { tools: { name: string }[] } };
    expect(body.result.tools).toHaveLength(2);
  });
});
