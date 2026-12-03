import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  isWriteRisk,
  PolicyCondition,
  PolicyMode,
  RiskClass,
  Role,
  type ToolDefinition,
  type ToolPolicy,
  unreviewedPolicy,
  validatePolicy,
  WriteProtection,
} from "@opsdeck/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Core } from "../core";
import { agents, integrations, toolPolicies } from "../db/schema";
import { audit } from "../harness/audit";
import { iso } from "../lib/clock";

/** The built-in servers, shown on the Connected tools page next to the ones added by URL. */
export const BUILTIN_SERVERS: Record<string, string> = {
  crm: "CRM",
  docs: "Documents",
  email: "Email",
  messaging: "Texts",
  portal: "Portal browser",
};

/**
 * What the admin starts from when reviewing a tool. Only a suggestion: the server's hints are
 * shown but never trusted, and nothing runs on its own until an admin confirms (PLAN section 5).
 */
export function proposePolicy(def: Pick<ToolDefinition, "declared">): Omit<ToolPolicy, "tool"> {
  const d = def.declared ?? {};
  if (d.destructiveHint)
    return {
      reviewStatus: "reviewed",
      risk: "destructive",
      mode: "block",
      conditions: [],
      minApproverRole: "admin",
      protection: "manual",
    };
  if (d.readOnlyHint)
    return {
      reviewStatus: "reviewed",
      risk: "read",
      mode: "auto",
      conditions: [],
      minApproverRole: "approver",
      protection: null,
    };
  return {
    reviewStatus: "reviewed",
    risk: "write",
    mode: "approve",
    conditions: [],
    minApproverRole: "approver",
    protection: "manual",
  };
}

export const ToolReview = z.object({
  risk: RiskClass,
  mode: PolicyMode,
  conditions: z.array(PolicyCondition).default([]),
  minApproverRole: Role.default("approver"),
  protection: WriteProtection.nullable().default(null),
  /** The agents that should have this tool. Agents not listed lose it. */
  agentIds: z.array(z.string()).default([]),
});
export type ToolReview = z.infer<typeof ToolReview>;

export const AddServer = z.object({
  url: z
    .string()
    .url()
    .refine((u) => /^https?:\/\//.test(u), "Use an http or https URL"),
  name: z.string().trim().min(1).max(60).optional(),
});

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^(\d)/, "s$1")
    .slice(0, 24) || "server";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/**
 * MCP servers added by URL (Streamable HTTP). Their tools register as unreviewed, which means
 * every call asks a person first and no agent holds them until an admin reviews each one and
 * gives it to agents. Servers and reviews are stored, so they reconnect after a restart.
 */
export class Integrations {
  private clients = new Map<string, Client>();

  constructor(
    private core: Core,
    private opts: { timeoutMs?: number } = {},
  ) {}

  /** Record the built-in servers so the admin pages list every source of tools. */
  async recordBuiltins(counts: Record<string, number>) {
    const now = iso(this.core.clock.now());
    for (const [id, name] of Object.entries(BUILTIN_SERVERS)) {
      const row = {
        id,
        name,
        url: "in-process",
        enabled: true,
        builtin: true,
        health: "ok",
        lastSync: now,
        toolCount: counts[id] ?? 0,
      };
      await this.core.db
        .insert(integrations)
        .values(row)
        .onConflictDoUpdate({ target: integrations.id, set: row });
    }
  }

  private async open(url: string) {
    const client = new Client({ name: "opsdeck", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(url));
    const timeout = this.opts.timeoutMs ?? 10_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        client.connect(transport),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`no answer from ${url} within ${timeout / 1000}s`)),
            timeout,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    return client;
  }

  /** Register a connected server's tools, renaming any that clash with another server's tool. */
  private async register(id: string, client: Client) {
    const { tools } = this.core;
    const names = await tools.addMcp(id, client, {
      rename: (n) => {
        const existing = tools.get(n);
        return existing && existing.def.server !== id ? `${id}_${n}` : n;
      },
    });
    // New tools get an unreviewed policy row; an admin's earlier review is kept on reconnect.
    for (const name of names) {
      const def = tools.get(name)!.def;
      const p = unreviewedPolicy(name);
      await this.core.db
        .insert(toolPolicies)
        .values({
          tool: name,
          server: id,
          description: def.description,
          inputSchema: def.inputSchema,
          declared: def.declared ?? null,
          reviewStatus: p.reviewStatus,
          risk: p.risk,
          mode: p.mode,
          conditions: p.conditions,
          minApproverRole: p.minApproverRole,
          protection: p.protection,
        })
        .onConflictDoUpdate({
          target: toolPolicies.tool,
          set: { description: def.description, inputSchema: def.inputSchema, declared: def.declared ?? null },
        });
    }
    return names;
  }

  async add(input: z.infer<typeof AddServer>, by: string) {
    const url = input.url;
    const existing = (await this.core.db.select().from(integrations)).find((i) => i.url === url);
    if (existing)
      return { ok: false as const, code: "exists", error: `${existing.name} is already connected` };
    let client: Client;
    try {
      client = await this.open(url);
    } catch (e) {
      return { ok: false as const, code: "unreachable", error: `Couldn't connect: ${errText(e)}` };
    }
    const name = input.name ?? client.getServerVersion()?.name ?? new URL(url).host;
    const taken = new Set(
      (await this.core.db.select({ id: integrations.id }).from(integrations)).map((r) => r.id),
    );
    let id = slug(name);
    for (let n = 2; taken.has(id) || this.core.tools.all().some((t) => t.def.server === id); n++)
      id = `${slug(name)}_${n}`;
    let names: string[];
    try {
      names = await this.register(id, client);
    } catch (e) {
      await client.close().catch(() => undefined);
      return {
        ok: false as const,
        code: "bad_server",
        error: `Connected, but couldn't list tools: ${errText(e)}`,
      };
    }
    this.clients.set(id, client);
    const now = iso(this.core.clock.now());
    await this.core.txr.run(async (c) => {
      await c.tx.insert(integrations).values({
        id,
        name,
        url,
        enabled: true,
        builtin: false,
        health: "ok",
        lastSync: now,
        toolCount: names.length,
      });
      await audit(
        c.tx,
        {
          actor: { kind: "user", id: by },
          action: "integration.added",
          detail: { id, name, url, tools: names },
        },
        this.core.clock.now(),
      );
    });
    return { ok: true as const, integration: { id, name, url, toolCount: names.length }, tools: names };
  }

  /** Reconnect every stored server at startup. A server that's down stays listed as down. */
  async restore() {
    const rows = await this.core.db
      .select()
      .from(integrations)
      .where(and(eq(integrations.builtin, false), eq(integrations.enabled, true)));
    for (const r of rows) {
      try {
        const client = await this.open(r.url);
        const names = await this.register(r.id, client);
        this.clients.set(r.id, client);
        await this.core.db
          .update(integrations)
          .set({ health: "ok", lastSync: iso(this.core.clock.now()), toolCount: names.length })
          .where(eq(integrations.id, r.id));
      } catch (e) {
        console.warn(`Couldn't reconnect ${r.name} (${r.url}): ${errText(e)}`);
        await this.core.db.update(integrations).set({ health: "down" }).where(eq(integrations.id, r.id));
      }
    }
  }

  async remove(id: string, by: string) {
    const [row] = await this.core.db.select().from(integrations).where(eq(integrations.id, id));
    if (!row) return { ok: false as const, code: "not_found", error: "No such server" };
    if (row.builtin)
      return { ok: false as const, code: "builtin", error: "Built-in servers can't be removed" };
    const names = (await this.core.db.select().from(toolPolicies).where(eq(toolPolicies.server, id))).map(
      (p) => p.tool,
    );
    this.core.tools.removeServer(id);
    await this.clients
      .get(id)
      ?.close()
      .catch(() => undefined);
    this.clients.delete(id);
    await this.core.txr.run(async (c) => {
      for (const a of await c.tx.select().from(agents)) {
        const kept = a.tools.filter((t) => !names.includes(t));
        if (kept.length !== a.tools.length)
          await c.tx.update(agents).set({ tools: kept }).where(eq(agents.id, a.id));
      }
      await c.tx.delete(toolPolicies).where(eq(toolPolicies.server, id));
      await c.tx.delete(integrations).where(eq(integrations.id, id));
      await audit(
        c.tx,
        {
          actor: { kind: "user", id: by },
          action: "integration.removed",
          detail: { id, url: row.url, tools: names },
        },
        this.core.clock.now(),
      );
    });
    return { ok: true as const };
  }

  /**
   * An admin classifies a tool from an added server, sets its policy and picks which agents hold
   * it. The rules in validatePolicy hold, and an outside agent only ever gets reviewed read tools.
   */
  async review(tool: string, r: ToolReview, by: string) {
    const impl = this.core.tools.get(tool);
    if (!impl) return { ok: false as const, code: "not_found", error: `No tool named ${tool}` };
    // Built-in tools take their policies from the vertical template, re-applied on every boot.
    if (impl.def.server === "internal" || impl.def.server in BUILTIN_SERVERS)
      return {
        ok: false as const,
        code: "builtin",
        error: `${tool} is a built-in tool; its policy comes from the vertical template`,
      };
    const policy: ToolPolicy = {
      tool,
      reviewStatus: "reviewed",
      risk: r.risk,
      mode: r.mode,
      conditions: r.conditions,
      minApproverRole: r.minApproverRole,
      protection: isWriteRisk(r.risk) ? r.protection : null,
    };
    const problems = validatePolicy(policy);
    // PLAN section 5: of the tools an admin adds, only a reviewed read runs on its own.
    if (policy.mode === "auto" && policy.risk !== "read")
      problems.push(
        `${tool}: only a read tool can run on its own; a ${policy.risk} tool must ask first or be blocked`,
      );
    if (problems.length) return { ok: false as const, code: "invalid", error: problems.join("; ") };
    const team = await this.core.db.select().from(agents);
    const unknown = r.agentIds.filter((id) => !team.some((a) => a.id === id));
    if (unknown.length)
      return { ok: false as const, code: "invalid", error: `Unknown agent: ${unknown.join(", ")}` };
    const outsiders = team.filter((a) => a.role === "outside" && r.agentIds.includes(a.id));
    if (outsiders.length && policy.risk !== "read")
      return {
        ok: false as const,
        code: "invalid",
        error: `Outside agents only get read tools (${outsiders.map((a) => a.name).join(", ")})`,
      };

    const [before] = await this.core.db.select().from(toolPolicies).where(eq(toolPolicies.tool, tool));
    const def = this.core.tools.get(tool)!.def;
    await this.core.txr.run(async (c) => {
      const row = {
        reviewStatus: policy.reviewStatus,
        risk: policy.risk,
        mode: policy.mode,
        conditions: policy.conditions,
        minApproverRole: policy.minApproverRole,
        protection: policy.protection,
      };
      await c.tx
        .insert(toolPolicies)
        .values({
          tool,
          server: def.server,
          description: def.description,
          inputSchema: def.inputSchema,
          declared: def.declared ?? null,
          ...row,
        })
        .onConflictDoUpdate({ target: toolPolicies.tool, set: row });
      const given: string[] = [];
      const taken: string[] = [];
      for (const a of team) {
        const has = a.tools.includes(tool);
        const should = r.agentIds.includes(a.id);
        if (has === should) continue;
        (should ? given : taken).push(a.id);
        const tools = should ? [...a.tools, tool] : a.tools.filter((t) => t !== tool);
        await c.tx.update(agents).set({ tools }).where(eq(agents.id, a.id));
      }
      await audit(
        c.tx,
        {
          actor: { kind: "user", id: by },
          action: "tool.reviewed",
          tool,
          detail: {
            before: before
              ? {
                  reviewStatus: before.reviewStatus,
                  risk: before.risk,
                  mode: before.mode,
                  minApproverRole: before.minApproverRole,
                  protection: before.protection,
                  conditions: before.conditions,
                }
              : null,
            after: row,
            given,
            taken,
          },
        },
        this.core.clock.now(),
      );
    });
    return { ok: true as const, policy };
  }

  async close() {
    await Promise.allSettled([...this.clients.values()].map((c) => c.close()));
    this.clients.clear();
  }
}
