/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import type { Child } from "hono/jsx";
import type { PortalStore } from "./store";

const css = `
body{margin:0;background:#d4d0c8;font:11px Verdana,Tahoma,sans-serif;color:#000}
#hdr{background:linear-gradient(#0a246a,#3a6ea5);color:#fff;padding:6px 10px;font:bold 14px Tahoma}
#hdr small{font-weight:normal;font-size:10px;opacity:.8;margin-left:8px}
#nav{background:#ece9d8;border-bottom:1px solid #808080;padding:4px 10px}
#nav a{color:#0000cc;margin-right:14px}
#main{margin:10px;background:#fff;border:2px inset #fff;padding:10px;min-height:380px}
h2{font:bold 13px Tahoma;color:#0a246a;border-bottom:1px solid #0a246a;margin:0 0 8px}
table.grid{border-collapse:collapse;margin:6px 0}
table.grid td,table.grid th{border:1px solid #808080;padding:3px 6px;text-align:left}
table.grid th{background:#ece9d8}
input[type=text],textarea{font:11px Verdana;border:2px inset #fff;padding:2px}
button{font:11px Tahoma;background:#ece9d8;border:2px outset #fff;padding:2px 10px}
button:disabled{color:#a0a0a0}
.lbl{width:150px;font-weight:bold;vertical-align:top}
.err{color:#c00;font-weight:bold}
.ok{background:#ffffe1;border:1px solid #808080;padding:6px;margin:6px 0}
#ftr{margin:0 10px 10px;color:#404040;font-size:10px}`;

function Page(props: { store: PortalStore; title: string; children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>{`${props.title} - ${props.store.name}`}</title>
        <style>{css}</style>
      </head>
      <body>
        <div id="hdr">
          {props.store.name}
          <small>{props.store.theme.product}</small>
        </div>
        <div id="nav">
          <a href="/search">{props.store.theme.search.title}</a>
          <a href="/activity">Activity</a>
          <span style="float:right">Logged in as: {props.store.theme.loginAs}</span>
        </div>
        <div id="main">{props.children}</div>
        <div id="ftr">{props.store.theme.footer}</div>
      </body>
    </html>
  );
}

const money = (n: number) => `$${n.toFixed(2)}`;

export function createPortalApp(store: PortalStore) {
  const app = new Hono();
  const t = store.theme;
  const amountLabel = t.filing.amount.replace(/\s*\(\$\)$/, "");
  const noun = t.record.noun;
  const notFound = () => page("Not found", <p class="err">{`${noun} not found.`}</p>);
  const page = (title: string, body: Child) => (
    <Page store={store} title={title}>
      {body}
    </Page>
  );

  app.get("/", (c) => c.redirect("/search"));

  app.get("/search", (c) => {
    const q = c.req.query("q") ?? "";
    const rows = store.find(q);
    return c.html(
      page(
        t.search.title,
        <>
          <h2>{t.search.title}</h2>
          <form method="get" action="/search">
            {t.search.hint}: <input type="text" id="q" name="q" value={q} size={30} />{" "}
            <button type="submit" id="search_btn">
              Search
            </button>
          </form>
          {q && (
            <table class="grid" id="results">
              <tr>
                <th>{noun} #</th>
                <th>{t.record.holder}</th>
                <th>{t.record.line}</th>
                <th>Status</th>
              </tr>
              {rows.map((p) => (
                <tr>
                  <td>
                    <a href={`/policies/${p.id}`}>{p.id}</a>
                  </td>
                  <td>{p.holder}</td>
                  <td>{p.line}</td>
                  <td>{p.status}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colspan={4}>No records found.</td>
                </tr>
              )}
            </table>
          )}
        </>,
      ),
    );
  });

  app.get("/policies/:id", (c) => {
    const p = store.get(c.req.param("id"));
    if (!p) return c.html(notFound(), 404);
    return c.html(
      page(
        p.id,
        <>
          <h2>
            {noun} {p.id}
          </h2>
          <table class="grid" id="policy">
            <tr>
              <td class="lbl">{t.record.holder}</td>
              <td id="holder">{p.holder}</td>
            </tr>
            <tr>
              <td class="lbl">{t.record.line}</td>
              <td>{p.line}</td>
            </tr>
            <tr>
              <td class="lbl">Status</td>
              <td>{p.status}</td>
            </tr>
            <tr>
              <td class="lbl">{t.record.amount}</td>
              <td id="premium">{money(p.annualPremium)}</td>
            </tr>
            <tr>
              <td class="lbl">{t.record.date}</td>
              <td>{p.renewalDate}</td>
            </tr>
          </table>
          {t.endorsements && (
            <>
              <h2>Vehicles</h2>
              <table class="grid" id="vehicles">
                <tr>
                  <th>Year</th>
                  <th>Make</th>
                  <th>Model</th>
                  <th>VIN</th>
                </tr>
                {p.vehicles.map((v) => (
                  <tr>
                    <td>{v.year}</td>
                    <td>{v.make}</td>
                    <td>{v.model}</td>
                    <td>{v.vin}</td>
                  </tr>
                ))}
              </table>
            </>
          )}
          <p>
            {t.endorsements && (
              <>
                [{" "}
                <a href={`/policies/${p.id}/endorse`} id="endorse_link">
                  Add Vehicle (Endorsement)
                </a>{" "}
                ]{" "}
              </>
            )}
            [{" "}
            <a href={`/policies/${p.id}/claim`} id="claim_link">
              {t.filing.link}
            </a>{" "}
            ]
          </p>
        </>,
      ),
    );
  });

  const endorseForm = (id: string, f: Record<string, string>, quote?: number, error?: string) =>
    page(
      `Endorsement ${id}`,
      <>
        <h2>Add Vehicle — Policy {id}</h2>
        {error && (
          <p class="err" id="form_error">
            {error}
          </p>
        )}
        <form method="post" action={`/policies/${id}/endorse`}>
          <table>
            <tr>
              <td class="lbl">Year</td>
              <td>
                <input type="text" id="veh_year" name="veh_year" value={f.veh_year ?? ""} size={6} />
              </td>
            </tr>
            <tr>
              <td class="lbl">Make</td>
              <td>
                <input type="text" id="veh_make" name="veh_make" value={f.veh_make ?? ""} />
              </td>
            </tr>
            <tr>
              <td class="lbl">Model</td>
              <td>
                <input type="text" id="veh_model" name="veh_model" value={f.veh_model ?? ""} />
              </td>
            </tr>
            <tr>
              <td class="lbl">VIN</td>
              <td>
                <input type="text" id="veh_vin" name="veh_vin" value={f.veh_vin ?? ""} size={20} />
              </td>
            </tr>
            <tr>
              <td class="lbl">Effective date</td>
              <td>
                <input
                  type="text"
                  id="eff_date"
                  name="eff_date"
                  value={f.eff_date ?? ""}
                  placeholder="YYYY-MM-DD"
                />
              </td>
            </tr>
            <tr>
              <td class="lbl">Agent notes</td>
              <td>
                <textarea id="notes" name="notes" rows={2} cols={40}>
                  {f.notes ?? ""}
                </textarea>
              </td>
            </tr>
          </table>
          {quote !== undefined && (
            <div class="ok">
              Premium change:{" "}
              <b id="quote_result" data-amount={String(quote)}>
                +{money(quote)} / year
              </b>
              <input type="hidden" name="quote_token" value={String(quote)} />
            </div>
          )}
          <button type="submit" name="action" value="quote" id="quote_btn">
            Calculate Premium
          </button>{" "}
          <button type="submit" name="action" value="submit" id="submit_btn" disabled={quote === undefined}>
            Submit Endorsement
          </button>
        </form>
      </>,
    );

  app.get("/policies/:id/endorse", (c) => {
    const p = store.get(c.req.param("id"));
    if (!p || !t.endorsements) return c.html(notFound(), 404);
    return c.html(endorseForm(p.id, {}));
  });

  app.post("/policies/:id/endorse", async (c) => {
    const p = store.get(c.req.param("id"));
    if (!p || !t.endorsements) return c.html(notFound(), 404);
    const f = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
    const year = Number(f.veh_year);
    const vin = (f.veh_vin ?? "").trim().toUpperCase();
    if (!(year >= 1980 && year <= 2027)) return c.html(endorseForm(p.id, f, undefined, "Year is invalid."));
    if (!f.veh_make?.trim() || !f.veh_model?.trim())
      return c.html(endorseForm(p.id, f, undefined, "Make and model are required."));
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin))
      return c.html(endorseForm(p.id, f, undefined, "VIN must be 17 characters."));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.eff_date ?? ""))
      return c.html(endorseForm(p.id, f, undefined, "Effective date must be YYYY-MM-DD."));
    const quote = store.quote({ year, make: f.veh_make });
    if (f.action !== "submit") return c.html(endorseForm(p.id, f, quote));
    // The carrier re-rates at submit; a quote the agent saw earlier must still hold.
    if (Number(f.quote_token) !== quote)
      return c.html(
        endorseForm(p.id, f, quote, "Rates have changed since this quote. Please review the new premium."),
      );
    const s = store.endorse(
      p.id,
      { year, make: f.veh_make.trim(), model: f.veh_model.trim(), vin },
      f.eff_date!,
      f.notes ?? "",
    );
    return c.redirect(`/confirmations/${s.number}`);
  });

  const claimForm = (id: string, f: Record<string, string>, error?: string) =>
    page(
      `${t.filing.type} ${id}`,
      <>
        <h2>{`${t.filing.title} — ${noun} ${id}`}</h2>
        {error && (
          <p class="err" id="form_error">
            {error}
          </p>
        )}
        <form method="post" action={`/policies/${id}/claim`}>
          <table>
            <tr>
              <td class="lbl">{t.filing.date}</td>
              <td>
                <input
                  type="text"
                  id="loss_date"
                  name="loss_date"
                  value={f.loss_date ?? ""}
                  placeholder="YYYY-MM-DD"
                />
              </td>
            </tr>
            <tr>
              <td class="lbl">{t.filing.description}</td>
              <td>
                <textarea id="loss_desc" name="loss_desc" rows={3} cols={40}>
                  {f.loss_desc ?? ""}
                </textarea>
              </td>
            </tr>
            <tr>
              <td class="lbl">{t.filing.amount}</td>
              <td>
                <input type="text" id="est_amount" name="est_amount" value={f.est_amount ?? ""} size={10} />
              </td>
            </tr>
            <tr>
              <td class="lbl">Agent notes</td>
              <td>
                <textarea id="notes" name="notes" rows={2} cols={40}>
                  {f.notes ?? ""}
                </textarea>
              </td>
            </tr>
          </table>
          <button type="submit" id="submit_btn">
            {`Submit ${t.filing.type}`}
          </button>
        </form>
      </>,
    );

  app.get("/policies/:id/claim", (c) => {
    const p = store.get(c.req.param("id"));
    if (!p) return c.html(notFound(), 404);
    return c.html(claimForm(p.id, {}));
  });

  app.post("/policies/:id/claim", async (c) => {
    const p = store.get(c.req.param("id"));
    if (!p) return c.html(notFound(), 404);
    const f = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
    // Damage is often unknown at first notice of loss: a blank estimate is allowed, a bad one isn't.
    const amount = f.est_amount?.trim() ? Number(f.est_amount) : null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.loss_date ?? ""))
      return c.html(claimForm(p.id, f, `${t.filing.date} must be YYYY-MM-DD.`));
    if (!f.loss_desc?.trim()) return c.html(claimForm(p.id, f, `${t.filing.description} is required.`));
    if (amount !== null && !(amount > 0))
      return c.html(claimForm(p.id, f, `${amountLabel} must be a positive number.`));
    const s = store.fileClaim(p.id, f.loss_date!, f.loss_desc.trim(), amount, f.notes ?? "");
    return c.redirect(`/confirmations/${s.number}`);
  });

  app.get("/confirmations/:number", (c) => {
    const s = store.submissions.find((x) => x.number === c.req.param("number"));
    if (!s) return c.html(page("Not found", <p class="err">Confirmation not found.</p>), 404);
    return c.html(
      page(
        s.number,
        <>
          <h2>{s.type} accepted</h2>
          <div class="ok">
            Confirmation number: <b id="conf_number">{s.number}</b>
          </div>
          <table class="grid">
            <tr>
              <td class="lbl">{noun}</td>
              <td>{s.policyId}</td>
            </tr>
            <tr>
              <td class="lbl">Summary</td>
              <td>{s.summary}</td>
            </tr>
            <tr>
              <td class="lbl">{s.type === "Endorsement" ? "Premium change" : amountLabel}</td>
              <td id="amount">{s.amount === null ? "Not estimated yet" : money(s.amount)}</td>
            </tr>
          </table>
          <p>
            <a href={`/policies/${s.policyId}`}>{`Return to ${noun.toLowerCase()}`}</a>
          </p>
        </>,
      ),
    );
  });

  app.get("/activity", (c) => {
    const q = (c.req.query("q") ?? "").trim();
    const rows = store.submissions.filter((s) => !q || s.notes.includes(q) || s.number === q).reverse();
    return c.html(
      page(
        "Activity",
        <>
          <h2>Recent Activity</h2>
          <form method="get" action="/activity">
            Search notes: <input type="text" name="q" value={q} size={40} />{" "}
            <button type="submit">Search</button>
          </form>
          <table class="grid" id="activity">
            <tr>
              <th>Number</th>
              <th>Type</th>
              <th>{noun}</th>
              <th>Summary</th>
              <th>Notes</th>
            </tr>
            {rows.map((s) => (
              <tr data-number={s.number}>
                <td>{s.number}</td>
                <td>{s.type}</td>
                <td>{s.policyId}</td>
                <td>{s.summary}</td>
                <td class="notes">{s.notes}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colspan={5}>No activity.</td>
              </tr>
            )}
          </table>
        </>,
      ),
    );
  });

  // Test hook, not linked from any page: simulate a rate change between quote and submit.
  app.post("/__test/surcharge", async (c) => {
    store.surcharge = Number((await c.req.json<{ amount: number }>()).amount);
    return c.json({ surcharge: store.surcharge });
  });

  return app;
}
