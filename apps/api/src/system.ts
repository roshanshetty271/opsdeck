import { join } from "node:path";
import { CrmStore, crmServer } from "@opsdeck/mcp-crm";
import { DocStore, docsServer } from "@opsdeck/mcp-docs";
import {
  emailServer,
  MailStore,
  type MailTransport,
  MemoryTransport,
  SmtpTransport,
} from "@opsdeck/mcp-email";
import { connectInProcess } from "@opsdeck/mcp-kit";
import { MockSmsTransport, messagingServer, SmsStore } from "@opsdeck/mcp-messaging";
import { PortalDriver, portalServer } from "@opsdeck/mcp-portal";
import { createPortalApp, PortalStore } from "@opsdeck/portal";
import { portalTheme, type Vertical } from "@opsdeck/verticals";
import { Core } from "./core";
import type { Db } from "./db/client";
import { AgentLoop } from "./harness/loop";
import { MockAdapter } from "./harness/model/mock";
import { OpenAICompatAdapter } from "./harness/model/openai-compat";
import { Pricing } from "./harness/model/pricing";
import { accountingScripts } from "./harness/model/scripts/accounting";
import { healthcareScripts } from "./harness/model/scripts/healthcare";
import { insuranceScripts } from "./harness/model/scripts/insurance";
import { legalScripts } from "./harness/model/scripts/legal";
import type { ModelAdapter } from "./harness/model/types";
import { Runner } from "./harness/runner";
import type { Clock } from "./lib/clock";
import { serveApp } from "./lib/serve";
import { Integrations } from "./tools/integrations";

export interface SystemOptions {
  db: Db;
  clock: Clock;
  vertical: Vertical;
  screensDir: string;
  model?: ModelAdapter;
  llm?: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    fallbackModel?: string;
    priceInput?: number;
    priceOutput?: number;
  };
  smtp?: { host: string; port: number; mailpitApi?: string };
  portalPort?: number;
  runner?: { heartbeatMs?: number; pollMs?: number };
  integrations?: { timeoutMs?: number };
}

export type System = Awaited<ReturnType<typeof createSystem>>;

/**
 * Wires the harness to its outside systems. The built-in MCP servers run in process here (real
 * MCP protocol over an in-memory transport); Docker Compose can run them as separate services.
 */
export async function createSystem(o: SystemOptions) {
  const core = new Core({ db: o.db, clock: o.clock, vertical: o.vertical });

  const crm = new CrmStore(o.vertical);
  const docs = new DocStore(o.vertical);
  const mail = new MailStore(o.vertical);
  const mailTransport: MailTransport = o.smtp
    ? new SmtpTransport(o.smtp, o.smtp.mailpitApi)
    : new MemoryTransport();
  const sms = new SmsStore();
  const smsTransport = new MockSmsTransport(sms);
  const portalStore = new PortalStore(o.vertical);
  const portalSite = await serveApp(createPortalApp(portalStore), o.portalPort ?? 0);
  const portalDriver = new PortalDriver(portalSite.url, o.screensDir, "/screens", (s) => void s);

  const servers = {
    crm: crmServer(crm),
    docs: docsServer(docs),
    email: emailServer(mail, mailTransport),
    messaging: messagingServer(sms, smsTransport),
    portal: portalServer(portalDriver, portalTheme(o.vertical)),
  };
  const counts: Record<string, number> = {};
  for (const [id, def] of Object.entries(servers))
    counts[id] = (await core.tools.addMcp(id, await connectInProcess(def))).length;
  // Servers an admin added by URL reconnect with their reviewed policies; one that's down stays listed.
  const integrations = new Integrations(core, o.integrations);
  await integrations.recordBuiltins(counts);
  await integrations.restore();

  const llm = o.llm ?? {};
  const model =
    o.model ??
    (llm.apiKey
      ? new OpenAICompatAdapter(
          {
            apiKey: llm.apiKey,
            baseUrl: llm.baseUrl ?? "https://openrouter.ai/api/v1",
            fallbackModel: llm.fallbackModel || undefined,
          },
          new Pricing(
            llm.baseUrl ?? "https://openrouter.ai/api/v1",
            llm.priceInput ? { input: llm.priceInput, output: llm.priceOutput ?? 0 } : undefined,
          ),
        )
      : new MockAdapter({
          ...insuranceScripts,
          ...healthcareScripts,
          ...legalScripts,
          ...accountingScripts,
        }));
  const modelName = llm.apiKey ? (llm.model ?? "deepseek/deepseek-v4.1-flash-1017") : "mock";
  core.mockModel = model.mock;
  const loop = new AgentLoop(core, model, modelName);
  const runner = new Runner(core, loop, o.runner);

  return {
    core,
    loop,
    runner,
    model,
    modelName,
    integrations,
    stores: { crm, docs, mail, mailTransport, sms, portal: portalStore },
    portal: { url: portalSite.url, driver: portalDriver },
    screensDir: o.screensDir,
    async close() {
      await runner.stop();
      await integrations.close();
      await portalDriver.close();
      await portalSite.close();
      await core.bus.flush();
    },
  };
}

export const defaultScreensDir = (root: string) => join(root, "data", "screens");
