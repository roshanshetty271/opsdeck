import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type ServerDef, ToolError, tool } from "@opsdeck/mcp-kit";
import { defaultPortalTheme, type PortalTheme } from "@opsdeck/verticals";
import { type Browser, chromium, type Page } from "playwright";
import { z } from "zod";

/**
 * Drives the carrier portal (a website with no API) with fixed Playwright scripts. Writes are
 * deterministic: a submit re-opens the record, refills every field from the approved input and
 * re-reads the quote, so nothing depends on what was left on screen.
 */
export class PortalDriver {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private lock: Promise<unknown> = Promise.resolve();
  private shot = 0;

  constructor(
    readonly baseUrl: string,
    readonly screensDir: string,
    readonly screensPath = "/screens",
    readonly onScreen?: (s: { url: string; screenshot: string; caption: string }) => void,
  ) {
    mkdirSync(screensDir, { recursive: true });
  }

  /** One browser per Portal slot; calls are serialized so two scripts never share the page at once. */
  run<T>(fn: (page: Page) => Promise<T>): Promise<T> {
    const next = this.lock.then(async () => {
      if (!this.browser) this.browser = await chromium.launch();
      if (!this.page || this.page.isClosed())
        this.page = await this.browser.newPage({ viewport: { width: 1024, height: 700 } });
      return fn(this.page);
    });
    this.lock = next.catch(() => undefined);
    return next;
  }

  async screenshot(page: Page, caption: string) {
    const file = `portal-${Date.now()}-${++this.shot}.png`;
    await page.screenshot({ path: join(this.screensDir, file) });
    const s = { url: page.url(), screenshot: `${this.screensPath}/${file}`, caption };
    this.onScreen?.(s);
    return s;
  }

  async goto(page: Page, path: string) {
    await page.goto(new URL(path, this.baseUrl).toString());
  }

  async close() {
    await this.browser?.close();
    this.browser = null;
    this.page = null;
  }
}

/** The slice of a DOM table row these scripts read, so this compiles without DOM types. */
type Row = { querySelectorAll(selector: string): ArrayLike<{ textContent: string | null }> };

const Vehicle = z.object({
  year: z.number().int().min(1980).max(2027),
  make: z.string().min(1),
  model: z.string().min(1),
  vin: z.string().length(17),
});
type Vehicle = z.infer<typeof Vehicle>;

async function fillEndorsement(page: Page, v: Vehicle, effective: string, notes?: string) {
  await page.fill("#veh_year", String(v.year));
  await page.fill("#veh_make", v.make);
  await page.fill("#veh_model", v.model);
  await page.fill("#veh_vin", v.vin);
  await page.fill("#eff_date", effective);
  if (notes !== undefined) await page.fill("#notes", notes);
  await page.click("#quote_btn");
  await page.waitForLoadState("domcontentloaded");
  const err = await page
    .locator("#form_error")
    .textContent({ timeout: 200 })
    .catch(() => null);
  if (err) throw new ToolError(`The portal rejected the form: ${err}`, "portal_validation");
  return Number(await page.locator("#quote_result").getAttribute("data-amount"));
}

const opsdeckRef = (key: string) => `OpsDeck ref ${key}`;

async function findByRef(d: PortalDriver, page: Page, key: string) {
  await d.goto(page, `/activity?q=${encodeURIComponent(opsdeckRef(key))}`);
  const row = page.locator("#activity tr[data-number]").first();
  return (await row.count()) ? await row.getAttribute("data-number") : null;
}

/** The theme only changes words the model reads; every vertical's portal has the same pages. */
export function portalServer(d: PortalDriver, theme: PortalTheme = defaultPortalTheme): ServerDef {
  const noun = theme.record.noun.toLowerCase();
  const filing = theme.filing;
  const amountLabel = filing.amount.replace(/\s*\(\$\)$/, "").toLowerCase();
  const reconcile = (name: string) =>
    tool({
      name,
      description:
        "Internal: check the portal's activity log for a submission carrying this OpsDeck reference.",
      input: { idempotency_key: z.string() },
      annotations: { readOnlyHint: true },
      handler: ({ idempotency_key }) =>
        d.run(async (page) => {
          const number = await findByRef(d, page, idempotency_key);
          return number
            ? {
                text: `Found ${number}.`,
                data: { found: true, evidence: `${number} in the portal's activity log`, number },
              }
            : {
                text: "Not found.",
                data: { found: false, authoritative: true, detail: "no activity carries this reference" },
              };
        }),
    });

  return {
    name: "portal",
    version: "0.1.0",
    tools: [
      tool({
        name: "portal_find_record",
        description: `Search the portal by ${theme.search.hint.replace(/#/, "number").toLowerCase()}.`,
        input: { query: z.string().min(1) },
        annotations: { readOnlyHint: true },
        handler: ({ query }) =>
          d.run(async (page) => {
            await d.goto(page, `/search?q=${encodeURIComponent(query)}`);
            const rows = await page
              .locator("#results tr")
              .evaluateAll((trs) =>
                trs
                  .slice(1)
                  .map((tr) =>
                    Array.from(
                      (tr as unknown as Row).querySelectorAll("td"),
                      (td) => td.textContent?.trim() ?? "",
                    ),
                  ),
              );
            const hits = rows
              .filter((r) => r.length === 4)
              .map(([id, holder, line, status]) => ({ id, holder, line, status }));
            const s = await d.screenshot(page, `Search: ${query}`);
            return {
              text: hits.length
                ? hits.map((h) => `${h.id} · ${h.holder} · ${h.status}`).join("\n")
                : "No records found.",
              data: { records: hits, ...s },
            };
          }),
      }),
      tool({
        name: "portal_open_record",
        description: theme.endorsements
          ? "Open a policy in the carrier portal and read its details and vehicles."
          : `Open a ${noun} in the portal and read its details.`,
        input: { policy_id: z.string() },
        annotations: { readOnlyHint: true },
        handler: ({ policy_id }) =>
          d.run(async (page) => {
            await d.goto(page, `/policies/${encodeURIComponent(policy_id)}`);
            if (!(await page.locator("#policy").count()))
              throw new ToolError(`${theme.record.noun} ${policy_id} not found in the portal`, "not_found");
            const holder = await page.locator("#holder").textContent();
            const premium = await page.locator("#premium").textContent();
            const vehicles = await page
              .locator("#vehicles tr")
              .evaluateAll((trs) =>
                trs
                  .slice(1)
                  .map((tr) =>
                    Array.from(
                      (tr as unknown as Row).querySelectorAll("td"),
                      (td) => td.textContent?.trim() ?? "",
                    ).join(" "),
                  ),
              );
            const s = await d.screenshot(page, `Policy ${policy_id}`);
            return {
              text: `${policy_id}: ${holder}, ${theme.record.amount.toLowerCase()} ${premium}.${vehicles.length ? ` Vehicles: ${vehicles.join("; ")}` : ""}`,
              data: { policyId: policy_id, holder, premium, vehicles, ...s },
            };
          }),
      }),
      tool({
        name: "portal_fill_form",
        description:
          "Fill the add-vehicle endorsement form and read back the premium change. Does not submit.",
        input: {
          policy_id: z.string(),
          vehicle: Vehicle,
          effective_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        },
        handler: ({ policy_id, vehicle, effective_date }) =>
          d.run(async (page) => {
            await d.goto(page, `/policies/${encodeURIComponent(policy_id)}/endorse`);
            const quote = await fillEndorsement(page, vehicle, effective_date);
            const s = await d.screenshot(page, `Endorsement filled: +$${quote}/yr`);
            return {
              text: `Form filled. Premium change: +$${quote} a year. Not submitted.`,
              data: { premium_change: quote, ...s },
            };
          }),
      }),
      tool({
        name: "portal_submit",
        description:
          "Submit the add-vehicle endorsement. Pass the premium change you read back as expected_premium_change; if the portal's quote differs, nothing is submitted.",
        input: {
          policy_id: z.string(),
          vehicle: Vehicle,
          effective_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          expected_premium_change: z.number(),
        },
        handler: ({ policy_id, vehicle, effective_date, expected_premium_change }, ctx) =>
          d.run(async (page) => {
            if (!ctx.idempotencyKey) throw new ToolError("portal_submit needs an idempotency key", "no_key");
            const prior = await findByRef(d, page, ctx.idempotencyKey);
            if (prior)
              return {
                text: `Already submitted: confirmation ${prior}.`,
                data: { confirmation: prior, replayed: true },
              };
            // Rebuild from the approved input, never from the screen.
            await d.goto(page, `/policies/${encodeURIComponent(policy_id)}/endorse`);
            const quote = await fillEndorsement(
              page,
              vehicle,
              effective_date,
              opsdeckRef(ctx.idempotencyKey),
            );
            if (quote !== expected_premium_change) {
              await d.screenshot(page, `Quote changed: now +$${quote}/yr`);
              throw new ToolError(
                `Quote changed: the portal now says +$${quote} a year, not +$${expected_premium_change}. Nothing was submitted.`,
                "verify_failed",
              );
            }
            await page.click("#submit_btn");
            await page.waitForLoadState("domcontentloaded");
            const err = await page
              .locator("#form_error")
              .textContent({ timeout: 200 })
              .catch(() => null);
            if (err) throw new ToolError(`The portal refused the submission: ${err}`, "verify_failed");
            const confirmation = (await page.locator("#conf_number").textContent())?.trim();
            const s = await d.screenshot(page, `Endorsement accepted: ${confirmation}`);
            return {
              text: `Endorsement submitted. Confirmation ${confirmation}. Premium change +$${quote} a year.`,
              data: { confirmation, premium_change: quote, ...s },
            };
          }),
      }),
      tool({
        name: "portal_file_claim",
        description: filing.tool,
        input: {
          policy_id: z.string().describe(`The ${noun} number.`),
          loss_date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .describe(filing.dateHint),
          description: z.string().min(5),
          estimated_amount: z
            .number()
            .positive()
            .optional()
            .describe(
              theme.endorsements
                ? "Damage estimate in dollars, only if someone gave one. Leave it out rather than guess."
                : `The ${amountLabel} in dollars, only if someone gave one. Leave it out rather than guess.`,
            ),
        },
        handler: ({ policy_id, loss_date, description, estimated_amount }, ctx) =>
          d.run(async (page) => {
            if (!ctx.idempotencyKey)
              throw new ToolError("portal_file_claim needs an idempotency key", "no_key");
            const prior = await findByRef(d, page, ctx.idempotencyKey);
            if (prior)
              return {
                text: `Already filed: ${filing.type.toLowerCase()} ${prior}.`,
                data: { claim_number: prior, replayed: true },
              };
            await d.goto(page, `/policies/${encodeURIComponent(policy_id)}/claim`);
            await page.fill("#loss_date", loss_date);
            await page.fill("#loss_desc", description);
            await page.fill("#est_amount", estimated_amount === undefined ? "" : String(estimated_amount));
            await page.fill("#notes", opsdeckRef(ctx.idempotencyKey));
            await page.click("#submit_btn");
            await page.waitForLoadState("domcontentloaded");
            const err = await page
              .locator("#form_error")
              .textContent({ timeout: 200 })
              .catch(() => null);
            if (err)
              throw new ToolError(
                `The portal rejected the ${filing.type.toLowerCase()}: ${err}`,
                "portal_validation",
              );
            const claim = (await page.locator("#conf_number").textContent())?.trim();
            const s = await d.screenshot(page, `${filing.type} filed: ${claim}`);
            return {
              text: `${filing.type} filed. ${filing.type === "Claim" ? "Claim" : "Confirmation"} number ${claim}.`,
              data: { claim_number: claim, ...s },
            };
          }),
      }),
      reconcile("reconcile_portal_submit"),
      reconcile("reconcile_portal_file_claim"),
    ],
  };
}
