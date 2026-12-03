import type { Message, Tool } from "@ag-ui/core";
import { describe, expect, it } from "vitest";
import { createOutsideAgent, decide, explicitSteps, personIn } from "../src/agent";

const tool = (name: string): Tool => ({ name, description: name, parameters: { type: "object" } });
const user = (content: string): Message => ({ id: "u", role: "user", content });
const called = (id: string, name: string, args = "{}"): Message => ({
  id: `a-${id}`,
  role: "assistant",
  toolCalls: [{ id, type: "function", function: { name, arguments: args } }],
});
const result = (id: string, content: string, error?: string): Message => ({
  id: `t-${id}`,
  role: "tool",
  toolCallId: id,
  content,
  ...(error ? { error } : {}),
});

describe("reference outside agent", () => {
  it("reads explicit instructions in order", () => {
    expect(
      explicitSteps('Call the tool a_b with {"x":{"y":"}"}} then call the tool c with {"n":1}.'),
    ).toEqual([
      { tool: "a_b", args: { x: { y: "}" } } },
      { tool: "c", args: { n: 1 } },
    ]);
  });

  it("finds the person in an OpsDeck brief", () => {
    expect(personIn("Task T-3: Look up Jordan Smith and send a check-in")).toBe("Jordan Smith");
  });

  it("uses only tools the host offers", () => {
    const m = [user('call the tool lookup with {"code":"7"}')];
    expect(decide(m, [tool("lookup")])).toMatchObject({ kind: "call", tool: "lookup", args: { code: "7" } });
    expect(decide(m, []).kind).toBe("reply");
  });

  it("continues from the result it was sent, and stops on a rejection without retrying", () => {
    const task = user('call the tool lookup with {"code":"7"} and include the word "kiwi"');
    const ok = decide([task, called("c1", "lookup"), result("c1", "code 7-edited")], [tool("lookup")]);
    expect(ok).toEqual({ kind: "reply", say: "Done. lookup returned: code 7-edited kiwi" });
    const no = decide(
      [task, called("c1", "lookup"), result("c1", "rejected: no", "rejected: no")],
      [tool("lookup")],
    );
    expect(no.kind).toBe("reply");
    expect((no as { say: string }).say).toContain("didn't go through");
  });

  it("looks someone up, then asks to email them", () => {
    const tools = [tool("search_customers"), tool("send_email")];
    const task = user("Task T-9: Look up Jordan Smith and send them a check-in");
    expect(decide([task], tools)).toMatchObject({
      tool: "search_customers",
      args: { query: "Jordan Smith" },
    });
    const d = decide(
      [task, called("c1", "search_customers"), result("c1", "Jordan Smith (CU-1001) · jordan@example.com")],
      tools,
    );
    expect(d).toMatchObject({ kind: "call", tool: "send_email", args: { to: "jordan@example.com" } });
  });

  it("streams valid AG-UI events and keeps thread state", async () => {
    const app = createOutsideAgent();
    const run = async (threadId: string, messages: Message[]) => {
      const res = await app.request("/agent", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({
          threadId,
          runId: crypto.randomUUID(),
          messages,
          tools: [tool("lookup")],
          context: [],
        }),
      });
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      const body = await res.text();
      return body
        .split("\n\n")
        .filter((b) => b.startsWith("data:"))
        .map((b) => JSON.parse(b.slice(5)));
    };
    const first = await run("t1", [user('call the tool lookup with {"code":"9"}')]);
    expect(first[0].type).toBe("RUN_STARTED");
    expect(first.at(-1).type).toBe("RUN_FINISHED");
    const callId = first.find((e) => e.type === "TOOL_CALL_START").toolCallId;
    // Only the new tool result: the agent continues from its own thread state.
    const second = await run("t1", [result(callId, "code 9")]);
    const said = second
      .filter((e) => e.type === "TEXT_MESSAGE_CONTENT")
      .map((e) => e.delta)
      .join("");
    expect(said).toBe("Done. lookup returned: code 9");
  });
});
