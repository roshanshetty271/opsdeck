import type { PolicyCondition } from "@opsdeck/shared";
import {
  CircleAlert,
  Palette,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShieldQuestion,
  Trash2,
  Wrench,
} from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { ApiError, api, getUser } from "../lib/api";
import { ago, cx } from "../lib/format";
import { type Branding, setBranding, useStore } from "../lib/store";
import { AgentAvatar, BrandMark } from "./Avatar";
import { PageHeader, Sheet } from "./Panels";

type Risk = "read" | "internal" | "write" | "external" | "destructive";
type Mode = "auto" | "approve" | "block";
type Protection = "idempotent" | "reconcilable" | "manual";

interface Policy {
  mode: Mode;
  risk: Risk;
  reviewStatus: "reviewed" | "unreviewed";
  minApproverRole: string;
  protection: Protection | null;
  conditions: PolicyCondition[];
}

interface ToolRow {
  name: string;
  server: string;
  description: string;
  inputSchema: { properties?: Record<string, { type?: string; description?: string }>; required?: string[] };
  declared?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  builtin: boolean;
  policy: Policy | null;
  proposal: Omit<Policy, "reviewStatus"> | null;
  agentIds: string[];
}

interface Integration {
  id: string;
  name: string;
  url: string;
  builtin: boolean;
  health: string;
  lastSync: string | null;
  toolCount: number;
}

const MODE_STYLE: Record<Mode, { cls: string; label: string }> = {
  auto: { cls: "bg-emerald-50 text-emerald-800 ring-emerald-200/70", label: "Runs on its own" },
  approve: { cls: "bg-amber-50 text-amber-800 ring-amber-200/70", label: "Asks first" },
  block: { cls: "bg-red-50 text-red-700 ring-red-200/70", label: "Blocked" },
};

const RISKS: { id: Risk; label: string; hint: string }[] = [
  { id: "read", label: "Read", hint: "Only looks things up" },
  { id: "internal", label: "Internal", hint: "Writes inside OpsDeck only" },
  { id: "write", label: "Write", hint: "Changes a record in another system" },
  { id: "external", label: "External", hint: "Reaches someone outside the company" },
  { id: "destructive", label: "Destructive", hint: "Deletes, or can't be undone" },
];

const PROTECTIONS: { id: Protection; label: string; hint: string }[] = [
  { id: "idempotent", label: "Idempotent", hint: "The server honors our key, so a resend is safe" },
  { id: "reconcilable", label: "Reconcilable", hint: "We can check whether it happened" },
  { id: "manual", label: "Manual", hint: "A person decides whether it went through" },
];

const isWrite = (r: Risk) => r === "write" || r === "external" || r === "destructive";

const field =
  "w-full rounded-lg bg-white px-3 py-2 text-[13.5px] ring-1 ring-line outline-none transition-shadow placeholder:text-faint focus:ring-2 focus:ring-ink/80";

const errorText = (e: unknown) =>
  e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Something went wrong";

function useIsAdmin() {
  const users = useStore((s) => s.users);
  return users.find((u) => u.id === getUser())?.role === "admin";
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { id: T; label: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex shrink-0 rounded-lg bg-sunken p-0.5 ring-1 ring-line ring-inset"
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cx(
            "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium text-[12.5px] transition-colors",
            value === o.id ? "bg-white text-ink shadow-card" : "text-muted hover:text-ink",
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Admin pages: connected tools (add a server by URL, review its tools) and branding. */
export function ToolsAdmin() {
  const [tab, setTab] = useState<"tools" | "branding">("tools");
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-panel shadow-panel">
      <PageHeader
        icon={tab === "tools" ? <Wrench size={17} /> : <Palette size={17} />}
        title={tab === "tools" ? "Connected tools" : "Branding"}
        subtitle={
          tab === "tools"
            ? "Every tool runs through the gateway. Tools from servers added by URL ask first and reach no agent until an admin reviews them."
            : "The name, color and logo your team sees. Each client deployment can carry its own."
        }
        right={
          <Segmented
            label="Admin pages"
            value={tab}
            onChange={setTab}
            options={[
              { id: "tools", label: "Tools", icon: <Wrench size={13} /> },
              { id: "branding", label: "Branding", icon: <Palette size={13} /> },
            ]}
          />
        }
      />
      <div className="flex-1 overflow-y-auto">{tab === "tools" ? <ToolsPage /> : <BrandingPage />}</div>
    </div>
  );
}

function ToolsPage() {
  const isAdmin = useIsAdmin();
  const [tools, setTools] = useState<ToolRow[] | null>(null);
  const [servers, setServers] = useState<Integration[]>([]);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    try {
      const [t, s] = await Promise.all([api<ToolRow[]>("/tools"), api<Integration[]>("/integrations")]);
      setTools(t);
      setServers(s);
      setLoadError("");
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const list = tools ?? [];
  const added = servers.filter((s) => !s.builtin);
  const waiting = list.filter((t) => !t.builtin && t.policy?.reviewStatus !== "reviewed").length;
  const groups = [...new Set(list.map((t) => t.server))].sort((a, b) => {
    const rank = (id: string) => (id === "internal" ? 2 : servers.find((s) => s.id === id)?.builtin ? 1 : 0);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  const serverName = (id: string) =>
    id === "internal" ? "OpsDeck" : (servers.find((s) => s.id === id)?.name ?? id);
  const current = list.find((t) => t.name === reviewing) ?? null;

  return (
    <div className="mx-auto max-w-[960px] space-y-7 px-6 py-6">
      {loadError && (
        <div className="flex items-center gap-2 rounded-xl bg-red-50 px-4 py-3 text-[13px] text-red-800 ring-1 ring-red-200">
          <CircleAlert size={15} /> Couldn't load tools: {loadError}
          <button type="button" onClick={load} className="ml-auto font-medium underline underline-offset-2">
            Try again
          </button>
        </div>
      )}

      <section aria-labelledby="servers-h">
        <div className="mb-2 flex items-baseline gap-2 px-1">
          <h2 id="servers-h" className="font-semibold text-[13.5px]">
            Servers
          </h2>
          <span className="text-[12px] text-faint">
            {servers.length - added.length} built in · {added.length} added by URL
          </span>
          {waiting > 0 && (
            <span className="ml-auto rounded-md bg-amber-50 px-2 py-0.5 font-medium text-[11.5px] text-amber-800 ring-1 ring-amber-200/70 ring-inset">
              {waiting} tool{waiting > 1 ? "s" : ""} waiting for review
            </span>
          )}
        </div>
        <div className="overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-line">
          {added.map((s) => (
            <ServerRow key={s.id} server={s} isAdmin={isAdmin} onChanged={load} />
          ))}
          {isAdmin ? (
            <AddServer onAdded={load} first={!added.length} />
          ) : (
            !added.length && (
              <div className="px-4 py-3 text-[12.5px] text-muted">
                No servers added yet. An admin can connect one by URL.
              </div>
            )
          )}
        </div>
      </section>

      {!tools &&
        !loadError &&
        [0, 1].map((i) => (
          <div key={i} className="space-y-2">
            <div className="shimmer h-4 w-24 rounded" />
            <div className="shimmer h-28 rounded-xl" />
          </div>
        ))}
      {groups.map((g) => {
        const rows = list.filter((t) => t.server === g);
        return (
          <section key={g}>
            <div className="mb-2 flex items-baseline gap-2 px-1">
              <h2 className="font-semibold text-[13.5px]">{serverName(g)}</h2>
              <span className="tnum text-[12px] text-faint">
                {rows.length} tool{rows.length > 1 ? "s" : ""}
              </span>
              {rows[0]?.builtin && (
                <span className="text-[11.5px] text-faint">· policies from the template</span>
              )}
            </div>
            <div className="divide-y divide-line overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-line">
              {rows.map((t) => (
                <ToolLine
                  key={t.name}
                  tool={t}
                  canReview={isAdmin && !t.builtin}
                  onReview={() => setReviewing(t.name)}
                />
              ))}
            </div>
          </section>
        );
      })}

      {current && (
        <ReviewSheet
          tool={current}
          onClose={() => setReviewing(null)}
          onSaved={async () => {
            setReviewing(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function HealthDot({ health }: { health: string }) {
  const ok = health === "ok";
  return (
    <span
      title={ok ? "Connected" : health === "down" ? "Not reachable" : "Unknown"}
      className={cx(
        "h-2 w-2 shrink-0 rounded-full",
        ok ? "bg-emerald-500" : health === "down" ? "bg-red-500" : "bg-stone-300",
      )}
    />
  );
}

function ServerRow({
  server,
  isAdmin,
  onChanged,
}: {
  server: Integration;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/admin/integrations/${server.id}`, { method: "DELETE" });
      onChanged();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-3 border-line border-b px-4 py-3">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sunken text-muted ring-1 ring-line ring-inset">
        <Plug size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-medium text-[13.5px]">{server.name}</span>
          <HealthDot health={server.health} />
          {server.health === "down" && <span className="text-[11.5px] text-red-700">Not reachable</span>}
        </div>
        <div className="truncate font-mono text-[11.5px] text-muted">{server.url}</div>
        {error && <div className="mt-1 text-[12px] text-red-700">{error}</div>}
      </div>
      <span className="tnum shrink-0 text-[12px] text-muted">
        {server.toolCount} tool{server.toolCount === 1 ? "" : "s"}
        {server.lastSync && ` · synced ${ago(server.lastSync)} ago`}
      </span>
      {isAdmin &&
        (confirming ? (
          <span className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={remove}
              className="rounded-md bg-red-600 px-2.5 py-1 font-medium text-[12px] text-white hover:bg-red-700 disabled:opacity-60"
            >
              {busy ? "Removing…" : "Remove server"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded-md px-2 py-1 text-[12px] text-muted hover:bg-sunken"
            >
              Keep
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label={`Remove ${server.name}`}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-faint hover:bg-red-50 hover:text-red-700"
          >
            <Trash2 size={14} />
          </button>
        ))}
    </div>
  );
}

function AddServer({ onAdded, first }: { onAdded: () => void; first: boolean }) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    setError("");
    setAdded("");
    try {
      const r = await api<{ integration: { name: string }; tools: string[] }>("/admin/integrations", {
        body: { url: url.trim(), ...(name.trim() ? { name: name.trim() } : {}) },
      });
      setAdded(
        `Connected ${r.integration.name}: ${r.tools.length} tool${r.tools.length === 1 ? "" : "s"} waiting for your review.`,
      );
      setUrl("");
      setName("");
      onAdded();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-2 bg-sunken/50 px-4 py-3.5">
      <div className="flex items-center gap-1.5 font-medium text-[12.5px] text-ink-soft">
        <Plus size={14} /> Add a server by URL
      </div>
      {first && (
        <p className="max-w-[65ch] text-[12px] text-muted leading-relaxed">
          Any MCP server that speaks Streamable HTTP. Its tools start out asking first, whatever the server
          says about them, and no agent gets them until you review each one.
        </p>
      )}
      <div className="flex gap-2">
        <input
          aria-label="Server URL"
          className={cx(field, "flex-[3] font-mono text-[12.5px]")}
          placeholder="http://localhost:4200/mcp"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          type="url"
          required
        />
        <input
          aria-label="Name (optional)"
          className={cx(field, "flex-[2]")}
          placeholder="Name (optional)"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
        />
        <button
          type="submit"
          disabled={busy || !url.trim()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-ink px-3.5 font-medium text-[13px] text-white transition-transform hover:bg-ink-soft active:scale-[0.98] disabled:opacity-50"
        >
          {busy ? <RefreshCw size={14} className="animate-spin" /> : <Plug size={14} />}
          {busy ? "Connecting…" : "Connect"}
        </button>
      </div>
      {error && (
        <div role="alert" className="flex items-center gap-1.5 text-[12.5px] text-red-700">
          <CircleAlert size={14} /> {error}
        </div>
      )}
      {added && (
        <div role="status" className="flex items-center gap-1.5 text-[12.5px] text-emerald-800">
          <ShieldCheck size={14} /> {added}
        </div>
      )}
    </form>
  );
}

function ToolLine({
  tool: t,
  canReview,
  onReview,
}: {
  tool: ToolRow;
  canReview: boolean;
  onReview: () => void;
}) {
  const reviewed = t.builtin || t.policy?.reviewStatus === "reviewed";
  const mode = MODE_STYLE[t.policy?.mode ?? "approve"];
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-medium font-mono text-[12.5px]">{t.name}</span>
          {!reviewed && (
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 font-medium text-[10.5px] text-amber-800 ring-1 ring-amber-200/70 ring-inset">
              <ShieldQuestion size={11} /> Needs review
            </span>
          )}
        </div>
        <div className="truncate text-[12px] text-muted">{t.description}</div>
      </div>
      {t.agentIds.length > 0 && (
        <span className="flex shrink-0 -space-x-1.5" title={`Held by ${t.agentIds.join(", ")}`}>
          {t.agentIds.slice(0, 4).map((id) => (
            <span key={id} className="rounded-[9px] ring-2 ring-white">
              <AgentAvatar id={id} size={20} showStatus={false} />
            </span>
          ))}
        </span>
      )}
      {t.policy?.conditions.length ? (
        <span className="tnum shrink-0 text-[11px] text-muted">
          {t.policy.conditions.length} condition{t.policy.conditions.length > 1 ? "s" : ""}
        </span>
      ) : null}
      {reviewed && t.policy?.protection && (
        <span className="shrink-0 rounded-md bg-sunken px-1.5 py-0.5 text-[11px] text-ink-soft ring-1 ring-line ring-inset">
          {t.policy.protection}
        </span>
      )}
      <span className="w-20 shrink-0 text-right text-[11.5px] text-muted capitalize">
        {reviewed ? (t.policy?.risk ?? "") : "unreviewed"}
      </span>
      <span
        className={cx(
          "w-[120px] shrink-0 rounded-md px-2 py-0.5 text-center font-medium text-[11px] ring-1 ring-inset",
          mode.cls,
        )}
      >
        {mode.label}
      </span>
    </>
  );
  if (!canReview) return <div className="flex items-center gap-3 px-4 py-2.5">{body}</div>;
  return (
    <button
      type="button"
      onClick={onReview}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-sunken/70 focus-visible:bg-sunken/70 focus-visible:outline-none"
      aria-label={`Review ${t.name}`}
    >
      {body}
    </button>
  );
}

function Choice<T extends string>({
  name,
  value,
  options,
  onChange,
  disabled,
}: {
  name: string;
  value: T | null;
  options: { id: T; label: string; hint?: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-1.5">
      {options.map((o) => {
        const off = disabled || o.disabled;
        return (
          <label
            key={o.id}
            className={cx(
              "flex cursor-pointer items-start gap-2.5 rounded-lg px-3 py-2 ring-1 ring-inset transition-colors",
              value === o.id ? "bg-ink/[0.04] ring-ink/70" : "ring-line hover:bg-sunken",
              off && "cursor-not-allowed opacity-45",
            )}
          >
            <input
              type="radio"
              name={name}
              className="mt-0.5 accent-[#1a1917]"
              checked={value === o.id}
              disabled={off}
              onChange={() => onChange(o.id)}
            />
            <span className="leading-tight">
              <span className="block font-medium text-[13px]">{o.label}</span>
              {o.hint && <span className="block text-[11.5px] text-muted">{o.hint}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <div className="mb-1.5 font-medium text-[12px] text-muted">{children}</div>;
}

/** The admin's review of one tool from an added server. */
function ReviewSheet({
  tool,
  onClose,
  onSaved,
}: {
  tool: ToolRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const agents = useStore((s) => s.agents);
  const start = tool.policy?.reviewStatus === "reviewed" ? tool.policy : (tool.proposal ?? tool.policy);
  const [risk, setRisk] = useState<Risk>(start?.risk ?? "write");
  const [mode, setMode] = useState<Mode>(start?.mode ?? "approve");
  const [protection, setProtection] = useState<Protection | null>(start?.protection ?? "manual");
  const [approver, setApprover] = useState(start?.minApproverRole ?? "approver");
  const amount = start?.conditions.find((c) => c.kind === "amount_over");
  const numeric = Object.entries(tool.inputSchema.properties ?? {})
    .filter(([, p]) => p.type === "number" || p.type === "integer")
    .map(([k]) => k);
  const [limitField, setLimitField] = useState(
    amount?.kind === "amount_over" ? amount.field : (numeric[0] ?? ""),
  );
  const [limit, setLimit] = useState(amount?.kind === "amount_over" ? String(amount.threshold) : "");
  const [holders, setHolders] = useState<string[]>(tool.agentIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const write = isWrite(risk);
  const autoAllowed = risk === "read";
  const effectiveMode: Mode =
    !autoAllowed && mode === "auto" ? "approve" : risk === "destructive" && mode === "auto" ? "block" : mode;
  const team = Object.values(agents).sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name),
  );
  const params = Object.entries(tool.inputSchema.properties ?? {});
  const hints = tool.declared ?? {};

  const save = async () => {
    setBusy(true);
    setError("");
    const other = (start?.conditions ?? []).filter((c) => c.kind !== "amount_over");
    const threshold = Number(limit);
    const conditions: PolicyCondition[] = [
      ...other,
      ...(limitField && limit.trim() && Number.isFinite(threshold)
        ? [{ kind: "amount_over" as const, field: limitField, threshold, minApproverRole: "admin" as const }]
        : []),
    ];
    try {
      await api(`/admin/tools/${tool.name}`, {
        method: "PUT",
        body: {
          risk,
          mode: effectiveMode,
          protection: write ? (protection ?? "manual") : null,
          minApproverRole: approver,
          conditions,
          agentIds: holders,
        },
      });
      onSaved();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Sheet
      title={tool.name}
      subtitle={
        tool.policy?.reviewStatus === "reviewed"
          ? "Reviewed. Change its policy or who holds it."
          : "Not reviewed yet: it asks first and no agent holds it."
      }
      icon={
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-50 text-amber-800 ring-1 ring-amber-200 ring-inset">
          <ShieldQuestion size={17} />
        </span>
      }
      onClose={onClose}
    >
      <div className="space-y-5">
        <div className="rounded-xl bg-sunken px-3.5 py-3 ring-1 ring-line ring-inset">
          <p className="text-[13px] leading-relaxed">{tool.description || "No description."}</p>
          {params.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {params.map(([k, p]) => (
                <span
                  key={k}
                  className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-ink-soft ring-1 ring-line"
                >
                  {k}
                  <span className="text-faint">: {p.type ?? "any"}</span>
                  {tool.inputSchema.required?.includes(k) ? "" : "?"}
                </span>
              ))}
            </div>
          )}
          <div className="mt-2.5 text-[11.5px] text-muted">
            The server says it's{" "}
            <strong className="font-medium text-ink-soft">
              {hints.destructiveHint ? "destructive" : hints.readOnlyHint ? "read-only" : "a write"}
            </strong>
            . That's a hint, not a guarantee: decide from what the tool actually does.
          </div>
        </div>

        <div>
          <Label>What can it do?</Label>
          <Choice
            name="Risk"
            value={risk}
            options={RISKS}
            onChange={(r) => {
              setRisk(r);
              if (r === "read") setMode("auto");
              else if (r === "destructive") setMode("block");
              else if (mode === "auto") setMode("approve");
              if (isWrite(r) && !protection) setProtection("manual");
            }}
          />
        </div>

        <div>
          <Label>When an agent calls it</Label>
          <Choice
            name="Mode"
            value={effectiveMode}
            onChange={setMode}
            options={[
              {
                id: "auto",
                label: "Runs on its own",
                hint: autoAllowed
                  ? "Reviewed reads can skip approval"
                  : "Only a read tool can run on its own",
                disabled: !autoAllowed,
              },
              { id: "approve", label: "Asks first", hint: "A person approves each call in the chat" },
              { id: "block", label: "Blocked", hint: "No agent can use it" },
            ]}
          />
        </div>

        {write && (
          <div>
            <Label>If OpsDeck crashes mid-call, how do we know it happened?</Label>
            <Choice name="Protection" value={protection} options={PROTECTIONS} onChange={setProtection} />
          </div>
        )}

        {effectiveMode === "approve" && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Who can approve</Label>
              <select className={field} value={approver} onChange={(e) => setApprover(e.target.value)}>
                <option value="approver">An approver or admin</option>
                <option value="admin">An admin only</option>
              </select>
            </div>
            {numeric.length > 0 && (
              <div>
                <Label>Admin above this amount</Label>
                <div className="flex gap-1.5">
                  <select
                    aria-label="Amount field"
                    className={cx(field, "w-auto font-mono text-[12px]")}
                    value={limitField}
                    onChange={(e) => setLimitField(e.target.value)}
                  >
                    {numeric.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                  <input
                    aria-label="Amount"
                    className={cx(field, "tnum")}
                    inputMode="decimal"
                    placeholder="None"
                    value={limit}
                    onChange={(e) => setLimit(e.target.value.replace(/[^\d.]/g, ""))}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <div>
          <Label>Give it to</Label>
          <div className="grid grid-cols-2 gap-1.5">
            {team.map((a) => {
              const outsider = a.role === "outside";
              const off = outsider && risk !== "read";
              const on = holders.includes(a.id);
              return (
                <label
                  key={a.id}
                  title={off ? "Outside agents only get read tools" : a.job}
                  className={cx(
                    "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 ring-1 ring-inset transition-colors",
                    on ? "bg-ink/[0.04] ring-ink/70" : "ring-line hover:bg-sunken",
                    off && "cursor-not-allowed opacity-45",
                  )}
                >
                  <input
                    type="checkbox"
                    className="accent-[#1a1917]"
                    checked={on && !off}
                    disabled={off}
                    onChange={(e) =>
                      setHolders((h) => (e.target.checked ? [...h, a.id] : h.filter((x) => x !== a.id)))
                    }
                  />
                  <AgentAvatar id={a.id} size={22} showStatus={false} />
                  <span className="truncate font-medium text-[12.5px]">{a.name}</span>
                </label>
              );
            })}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-1.5 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-800 ring-1 ring-red-200"
          >
            <CircleAlert size={14} className="mt-0.5 shrink-0" /> {error}
          </div>
        )}
        <div className="flex items-center gap-2 border-line border-t pt-4">
          <span className="text-[11.5px] text-faint">Saved to the audit log</span>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-lg px-3 py-2 text-[13px] text-muted hover:bg-sunken"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3.5 py-2 font-medium text-[13px] text-white transition-transform hover:bg-ink-soft active:scale-[0.98] disabled:opacity-60"
          >
            <ShieldCheck size={14} />
            {busy ? "Saving…" : tool.policy?.reviewStatus === "reviewed" ? "Save policy" : "Mark reviewed"}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

const SWATCHES = ["#1a1917", "#0f766e", "#1d4ed8", "#7c3aed", "#be123c", "#c2410c", "#15803d"];

function BrandingPage() {
  const isAdmin = useIsAdmin();
  const saved = useStore((s) => s.branding);
  const vertical = useStore((s) => s.vertical);
  const [draft, setDraft] = useState<Branding>(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const validColor = /^#[0-9a-fA-F]{6}$/.test(draft.color);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setDone(false);
    try {
      const b = await api<Branding>("/admin/branding", {
        method: "PUT",
        body: { product: draft.product.trim(), color: draft.color, logo: draft.logo?.trim() || null },
      });
      setBranding(b);
      setDraft(b);
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="mx-auto grid max-w-[960px] gap-8 px-6 py-6 md:grid-cols-[1fr_300px]">
      <div className="space-y-5">
        {!isAdmin && (
          <div className="rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-muted ring-1 ring-line ring-inset">
            Only an admin can change branding. Switch to Devon (admin) to edit.
          </div>
        )}
        <div>
          <Label>Product name</Label>
          <input
            className={field}
            value={draft.product}
            maxLength={40}
            disabled={!isAdmin}
            onChange={(e) => setDraft({ ...draft, product: e.target.value })}
            required
          />
          <p className="mt-1 text-[11.5px] text-faint">Shown in the sidebar and the browser tab.</p>
        </div>
        <div>
          <Label>Color</Label>
          <div className="flex flex-wrap items-center gap-2">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                disabled={!isAdmin}
                aria-label={`Use ${c}`}
                aria-pressed={draft.color.toLowerCase() === c}
                onClick={() => setDraft({ ...draft, color: c })}
                className={cx(
                  "h-7 w-7 rounded-lg ring-offset-2 transition-transform hover:scale-105 disabled:hover:scale-100",
                  draft.color.toLowerCase() === c ? "ring-2 ring-ink/70" : "ring-1 ring-black/10",
                )}
                style={{ background: c }}
              />
            ))}
            <input
              type="color"
              aria-label="Pick a color"
              disabled={!isAdmin}
              value={validColor ? draft.color : "#1a1917"}
              onChange={(e) => setDraft({ ...draft, color: e.target.value })}
              className="h-7 w-9 cursor-pointer rounded-lg bg-transparent"
            />
            <input
              aria-label="Hex color"
              className={cx(field, "w-28 font-mono text-[12.5px]", !validColor && "ring-red-300")}
              value={draft.color}
              disabled={!isAdmin}
              onChange={(e) => setDraft({ ...draft, color: e.target.value.trim() })}
            />
          </div>
          {!validColor && <p className="mt-1 text-[11.5px] text-red-700">Use a hex color like #0f766e.</p>}
        </div>
        <div>
          <Label>Logo</Label>
          <div className="flex items-center gap-2">
            <input
              className={cx(field, "w-28")}
              value={draft.logo ?? ""}
              maxLength={8}
              placeholder="🌊 or AB"
              disabled={!isAdmin}
              onChange={(e) => setDraft({ ...draft, logo: e.target.value || null })}
            />
            <span className="text-[11.5px] text-faint">
              An emoji or up to a few letters. Blank uses the deck mark.
            </span>
          </div>
        </div>
        {error && (
          <div role="alert" className="flex items-center gap-1.5 text-[12.5px] text-red-700">
            <CircleAlert size={14} /> {error}
          </div>
        )}
        {isAdmin && (
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={busy || !dirty || !validColor || !draft.product.trim()}
              className="rounded-lg bg-ink px-3.5 py-2 font-medium text-[13px] text-white transition-transform hover:bg-ink-soft active:scale-[0.98] disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save branding"}
            </button>
            {dirty && (
              <button
                type="button"
                onClick={() => setDraft(saved)}
                className="text-[13px] text-muted hover:text-ink"
              >
                Discard changes
              </button>
            )}
            {done && !dirty && (
              <span role="status" className="text-[12.5px] text-emerald-800">
                Saved. Everyone sees it on their next load.
              </span>
            )}
          </div>
        )}
      </div>

      <div>
        <Label>Preview</Label>
        <div className="overflow-hidden rounded-xl bg-side p-3 shadow-card ring-1 ring-line">
          <div className="flex items-center gap-2.5 px-1 pb-3">
            <BrandMark color={validColor ? draft.color : saved.color} logo={draft.logo?.trim() || null} />
            <div className="min-w-0 leading-tight">
              <div className="truncate font-semibold text-[15px] tracking-[-0.015em]">
                {draft.product.trim() || "Untitled"}
              </div>
              <div className="truncate text-[11.5px] text-muted">{vertical.name}</div>
            </div>
          </div>
          <div className="space-y-1.5">
            {[0.9, 0.7, 0.55].map((o) => (
              <div
                key={o}
                className="flex items-center gap-2 rounded-lg bg-white/60 px-2 py-1.5"
                style={{ opacity: o }}
              >
                <div className="h-6 w-6 rounded-md bg-stone-200" />
                <div className="h-2 flex-1 rounded bg-stone-200" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </form>
  );
}
