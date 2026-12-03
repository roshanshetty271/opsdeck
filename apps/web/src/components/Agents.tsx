import type { AguiCheck, ToolPolicy } from "@opsdeck/shared";
import {
  ArrowRight,
  Bot,
  Check,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { ApiError, api, getUser } from "../lib/api";
import { ago, cx } from "../lib/format";
import { type AgentRow, openChat, setState, useStore } from "../lib/store";
import { AgentAvatar, StatusPill } from "./Avatar";

/** Open an agent's profile on the Agents page. */
export const openProfile = (id: string) => setState(() => ({ view: "agents", profile: id }));

type ToolRow = { name: string; server: string; description: string; policy: ToolPolicy | null };

const MODE: Record<string, { cls: string; label: string }> = {
  auto: { cls: "bg-emerald-50 text-emerald-800 ring-emerald-200/70", label: "Runs on its own" },
  approve: { cls: "bg-amber-50 text-amber-800 ring-amber-200/70", label: "Asks first" },
  block: { cls: "bg-red-50 text-red-700 ring-red-200/70", label: "Blocked" },
};
const DOT: Record<string, string> = { auto: "bg-emerald-500", approve: "bg-amber-400", block: "bg-red-500" };
const ROLE_LABEL: Record<string, string> = {
  lead: "Lead",
  intake: "Intake",
  portal: "Portal",
  comms: "Comms",
  phone: "Phone",
  outside: "Outside agent",
};
const COLORS = ["#5a5fc8", "#2b8aa3", "#3e9463", "#c25680", "#cf7034", "#64748b", "#8b5cf6", "#b45309"];

const input =
  "w-full rounded-lg bg-white px-3 py-2 text-[14px] ring-1 ring-line outline-none transition-shadow placeholder:text-faint focus:ring-2 focus:ring-ink/80";
const primary =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-ink px-3 py-2 font-medium text-[13px] text-white shadow-card hover:bg-ink-soft disabled:bg-stone-200 disabled:text-stone-400 disabled:shadow-none";
const secondary =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 font-medium text-[13px] text-ink-soft ring-1 ring-line hover:bg-sunken disabled:opacity-50";

const isAdmin = (users: { id: string; role: string }[]) =>
  users.find((u) => u.id === getUser())?.role === "admin";

function Label({ htmlFor, children, hint }: { htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 flex items-baseline font-medium text-[12.5px] text-ink-soft">
      {children}
      {hint && <span className="ml-auto font-normal text-[11.5px] text-faint">{hint}</span>}
    </label>
  );
}

function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="font-semibold text-[13px]">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function Dialog({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click closes; Escape is handled above
    <div
      className="backdrop-in fixed inset-0 z-40 grid place-items-center bg-stone-900/25 p-4 backdrop-blur-[3px]"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="pop-in max-h-[88vh] w-full max-w-[520px] overflow-y-auto rounded-2xl bg-white shadow-pop ring-1 ring-black/[0.06]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start px-5 pt-4 pb-1">
          <div>
            <div className="font-semibold text-[16px] tracking-[-0.015em]">{title}</div>
            <div className="mt-0.5 text-[12.5px] text-muted">{subtitle}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto grid h-7 w-7 place-items-center rounded-lg text-faint hover:bg-sunken hover:text-ink"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        <div className="px-5 pt-3 pb-5">{children}</div>
      </div>
    </div>
  );
}

/** The conformance check's verdict and each item, required ones first. */
export function CheckResults({ check }: { check: AguiCheck }) {
  const items = [...check.items].sort((a, b) => Number(b.required) - Number(a.required));
  return (
    <div className="overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-line">
      <div
        className={cx(
          "flex items-center gap-2.5 px-4 py-3",
          check.passed ? "bg-emerald-50/70" : "bg-amber-50/70",
        )}
      >
        {check.passed ? (
          <ShieldCheck size={18} className="shrink-0 text-emerald-700" />
        ) : (
          <ShieldAlert size={18} className="shrink-0 text-amber-700" />
        )}
        <div className="min-w-0 flex-1 leading-tight">
          <div className="font-semibold text-[13.5px]">
            {check.passed ? "Passed the AG-UI check" : "Didn't pass the AG-UI check"}
          </div>
          <div className="mt-0.5 text-[12px] text-muted">
            {check.passed
              ? "It can use OpsDeck's tools through the gateway. It starts with read-only ones."
              : "It can chat, but it gets no tools until it passes."}{" "}
            Checked {ago(check.checkedAt) === "now" ? "just now" : `${ago(check.checkedAt)} ago`}.
          </div>
        </div>
        <span className="shrink-0 rounded-md bg-white/80 px-2 py-0.5 text-[11px] text-ink-soft ring-1 ring-line ring-inset">
          {check.continuation === "thread_state"
            ? "Keeps thread state"
            : check.continuation === "replay"
              ? "Needs full history"
              : "Continuation unknown"}
        </span>
      </div>
      <ul className="divide-y divide-line">
        {items.map((i) => (
          <li key={i.name} className="flex gap-2.5 px-4 py-2.5">
            {i.passed ? (
              <CircleCheck size={16} className="mt-px shrink-0 text-emerald-600" />
            ) : i.required ? (
              <CircleAlert size={16} className="mt-px shrink-0 text-red-600" />
            ) : (
              <CircleMinus size={16} className="mt-px shrink-0 text-faint" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-medium text-[13px]">{i.name}</span>
                {!i.required && <span className="text-[11px] text-faint">optional</span>}
              </div>
              <div className="mt-0.5 text-[12px] text-muted leading-relaxed">{i.detail}</div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddOutsideAgent({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [endpoint, setEndpoint] = useState("http://localhost:4300/agent");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ agent: AgentRow; check: AguiCheck } | null>(null);
  const valid = name.trim() && /^https?:\/\/\S+$/.test(endpoint.trim());

  if (done)
    return (
      <Dialog
        title={`${done.agent.name} joined the team`}
        subtitle={done.agent.agui?.endpoint ?? ""}
        onClose={onClose}
      >
        <CheckResults check={done.check} />
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            className={cx(primary, "flex-1")}
            onClick={() => {
              onClose();
              void openChat(`dm-${done.agent.id}`);
            }}
          >
            <MessageSquare size={14} /> Open its chat
          </button>
          <button
            type="button"
            className={secondary}
            onClick={() => {
              onClose();
              openProfile(done.agent.id);
            }}
          >
            See its profile
          </button>
        </div>
      </Dialog>
    );

  return (
    <Dialog
      title="Add an outside agent"
      subtitle="An agent built elsewhere joins over AG-UI. OpsDeck checks it first and runs its tools through the gateway."
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid || busy) return;
          setBusy(true);
          setError("");
          try {
            setDone(
              await api("/admin/agents/outside", { body: { name: name.trim(), endpoint: endpoint.trim() } }),
            );
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Label htmlFor="oa-name">Name</Label>
        <input
          id="oa-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Scout"
          className={input}
          autoFocus
        />
        <div className="mt-4">
          <Label htmlFor="oa-endpoint" hint="POST, answers with an AG-UI event stream">
            AG-UI endpoint
          </Label>
          <input
            id="oa-endpoint"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            className={cx(input, "font-mono text-[13px]")}
            spellCheck={false}
          />
        </div>
        <p className="mt-3 rounded-lg bg-sunken px-3 py-2 text-[12px] text-muted leading-relaxed ring-1 ring-line ring-inset">
          The check runs a short scripted task on four threads: it must use a tool OpsDeck passes at run time,
          continue from edited, rejected and blocked results, and keep each task's thread separate. Actions
          the agent takes on its own backend stay outside OpsDeck's approvals.
        </p>
        {error && <div className="mt-3 text-[12.5px] text-red-700">{error}</div>}
        <button type="submit" disabled={!valid || busy} className={cx(primary, "mt-4 w-full py-2.5")}>
          {busy ? (
            <>
              <LoaderCircle size={14} className="animate-spin" /> Running the check…
            </>
          ) : (
            "Check and add"
          )}
        </button>
      </form>
    </Dialog>
  );
}

function AddAgent({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({
    name: "",
    role: "comms",
    job: "",
    color: COLORS[5]!,
    instructions: "",
  });
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const ok = f.name.trim() && f.job.trim() && f.instructions.trim();
  return (
    <Dialog
      title="Add an agent"
      subtitle="A new agent plays one of the built-in roles with its own name and prompt. It starts with that role's tools."
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok) return;
          try {
            const r = await api<{ agent: AgentRow }>("/admin/agents", {
              body: { ...f, avatar: f.name.trim()[0]!.toUpperCase() },
            });
            onClose();
            openProfile(r.agent.id);
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <div className="grid grid-cols-[1fr_150px] gap-3">
          <div>
            <Label htmlFor="na-name">Name</Label>
            <input
              id="na-name"
              value={f.name}
              onChange={set("name")}
              placeholder="Renewals"
              className={input}
              autoFocus
            />
          </div>
          <div>
            <Label htmlFor="na-role">Role</Label>
            <select id="na-role" value={f.role} onChange={set("role")} className={input}>
              {["intake", "portal", "comms", "phone"].map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-4">
          <Label htmlFor="na-job" hint="One line">
            Job
          </Label>
          <input
            id="na-job"
            value={f.job}
            onChange={set("job")}
            placeholder="Writes renewal reminders"
            className={input}
          />
        </div>
        <div className="mt-4">
          <Label htmlFor="na-instructions">Instructions</Label>
          <textarea
            id="na-instructions"
            value={f.instructions}
            onChange={set("instructions")}
            rows={4}
            placeholder="How it should do its job, in a few plain sentences."
            className={cx(input, "resize-y leading-relaxed")}
          />
        </div>
        <ColorPicker value={f.color} onChange={(color) => setF({ ...f, color })} />
        {error && <div className="mt-3 text-[12.5px] text-red-700">{error}</div>}
        <button type="submit" disabled={!ok} className={cx(primary, "mt-5 w-full py-2.5")}>
          Add agent
        </button>
      </form>
    </Dialog>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <fieldset className="mt-4">
      <legend className="mb-1.5 font-medium text-[12.5px] text-ink-soft">Color</legend>
      <div className="flex gap-1.5">
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={c}
            aria-pressed={value === c}
            onClick={() => onChange(c)}
            className={cx(
              "grid h-7 w-7 place-items-center rounded-lg ring-offset-2",
              value === c && "ring-2 ring-ink",
            )}
            style={{ background: c }}
          >
            {value === c && <Check size={13} className="text-white" style={{ strokeWidth: 3 }} />}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function ToolChips({ names, tools }: { names: string[]; tools: ToolRow[] }) {
  if (!names.length) return <div className="text-[12.5px] text-muted">No tools: it can chat only.</div>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {names.map((n) => {
        const mode = MODE[tools.find((t) => t.name === n)?.policy?.mode ?? "approve"]!;
        return (
          <span
            key={n}
            title={mode.label}
            className={cx("rounded-md px-1.5 py-0.5 font-mono text-[11.5px] ring-1 ring-inset", mode.cls)}
          >
            {n}
          </span>
        );
      })}
    </div>
  );
}

function EditProfile({ agent, tools, onDone }: { agent: AgentRow; tools: ToolRow[]; onDone: () => void }) {
  const team = useStore((s) => Object.values(s.agents));
  const [f, setF] = useState({
    name: agent.name,
    job: agent.job,
    color: agent.color,
    instructions: agent.instructions,
    model: agent.model ?? "",
    tools: agent.tools,
    handoffTargets: agent.handoffTargets,
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const chatOnly = agent.role === "outside" && !!agent.agui && !agent.agui.check?.passed;
  const toggle = (k: "tools" | "handoffTargets", v: string) =>
    setF({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] });
  const servers = [...new Set(tools.map((t) => t.server))];
  return (
    <form
      className="mt-5 space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        setError("");
        try {
          await api(`/admin/agents/${agent.id}`, {
            method: "PATCH",
            body: { ...f, model: f.model.trim() || null },
          });
          onDone();
        } catch (err) {
          setError(err instanceof ApiError ? err.message : String(err));
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="ep-name">Name</Label>
          <input
            id="ep-name"
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            className={input}
          />
        </div>
        <div>
          <Label htmlFor="ep-model" hint="Blank uses the default">
            Model
          </Label>
          <input
            id="ep-model"
            value={f.model}
            onChange={(e) => setF({ ...f, model: e.target.value })}
            placeholder={agent.role === "outside" ? "Set by the agent" : "Default model"}
            disabled={agent.role === "outside"}
            className={cx(input, "font-mono text-[13px] disabled:bg-sunken")}
          />
        </div>
      </div>
      <div>
        <Label htmlFor="ep-job">Job</Label>
        <input
          id="ep-job"
          value={f.job}
          onChange={(e) => setF({ ...f, job: e.target.value })}
          className={input}
        />
      </div>
      {agent.role !== "outside" && (
        <div>
          <Label htmlFor="ep-instructions">Instructions</Label>
          <textarea
            id="ep-instructions"
            value={f.instructions}
            onChange={(e) => setF({ ...f, instructions: e.target.value })}
            rows={5}
            className={cx(input, "resize-y text-[13px] leading-relaxed")}
          />
        </div>
      )}
      <ColorPicker value={f.color} onChange={(color) => setF({ ...f, color })} />
      <fieldset disabled={chatOnly}>
        <legend className="mb-1.5 flex w-full items-baseline font-medium text-[12.5px] text-ink-soft">
          Tools
          <span className="ml-auto font-normal text-[11.5px] text-faint">
            {chatOnly ? "After it passes the AG-UI check" : `${f.tools.length} allowed`}
          </span>
        </legend>
        <div className="max-h-64 space-y-3 overflow-y-auto rounded-xl bg-sunken p-3 ring-1 ring-line ring-inset">
          {servers.map((s) => (
            <div key={s}>
              <div className="mb-1 font-medium text-[11px] text-faint uppercase tracking-wide">{s}</div>
              <div className="grid grid-cols-2 gap-1">
                {tools
                  .filter((t) => t.server === s)
                  .map((t) => {
                    const on = f.tools.includes(t.name);
                    return (
                      <label
                        key={t.name}
                        title={t.description}
                        className={cx(
                          "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-[12px]",
                          on ? "bg-white shadow-card ring-1 ring-line" : "hover:bg-white/70",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggle("tools", t.name)}
                          className="accent-ink"
                        />
                        <span className="min-w-0 flex-1 truncate font-mono">{t.name}</span>
                        <span
                          className={cx(
                            "h-1.5 w-1.5 shrink-0 rounded-full",
                            DOT[t.policy?.mode ?? "approve"],
                          )}
                        />
                      </label>
                    );
                  })}
              </div>
            </div>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={chatOnly}>
        <legend className="mb-1.5 font-medium text-[12.5px] text-ink-soft">Can hand work to</legend>
        <div className="flex flex-wrap gap-1.5">
          {team
            .filter((a) => a.id !== agent.id)
            .map((a) => {
              const on = f.handoffTargets.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle("handoffTargets", a.id)}
                  className={cx(
                    "flex items-center gap-1.5 rounded-lg py-1 pr-2.5 pl-1 text-[12.5px] ring-1 disabled:opacity-50",
                    on ? "bg-sunken ring-ink" : "ring-line hover:bg-sunken",
                  )}
                >
                  <AgentAvatar id={a.id} size={20} showStatus={false} /> {a.name}
                </button>
              );
            })}
        </div>
      </fieldset>
      {error && <div className="text-[12.5px] text-red-700">{error}</div>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={cx(primary, "flex-1")}>
          {saving ? "Saving…" : "Save changes"}
        </button>
        <button type="button" onClick={onDone} className={secondary}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Profile({ agent, tools, admin }: { agent: AgentRow; tools: ToolRow[]; admin: boolean }) {
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const team = useStore((s) => s.agents);
  const model = useStore((s) => s.model);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different agent starts a fresh view
  useEffect(() => {
    setEditing(false);
    setError("");
  }, [agent.id]);
  const check = agent.agui?.check ?? null;

  return (
    <div className="pop-in px-6 py-6" key={agent.id}>
      <div className="flex items-start gap-4">
        <AgentAvatar id={agent.id} size={56} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold text-[20px] tracking-[-0.02em]">{agent.name}</h2>
            <span className="rounded-md bg-sunken px-1.5 py-px text-[11px] text-ink-soft ring-1 ring-line ring-inset">
              {ROLE_LABEL[agent.role] ?? agent.role}
            </span>
            <StatusPill id={agent.id} />
          </div>
          <p className="mt-0.5 text-[13.5px] text-muted">{agent.job}</p>
          <div className="mt-1.5 font-mono text-[11.5px] text-faint">
            {agent.role === "outside"
              ? (agent.agui?.endpoint ?? "no endpoint")
              : (agent.model ?? (model.mock ? "mock model (no key)" : model.name))}
          </div>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <button type="button" className={secondary} onClick={() => void openChat(`dm-${agent.id}`)}>
            <MessageSquare size={14} /> Message
          </button>
          {admin && !editing && (
            <button type="button" className={secondary} onClick={() => setEditing(true)}>
              <Pencil size={13} /> Edit
            </button>
          )}
        </div>
      </div>

      {editing ? (
        <EditProfile agent={agent} tools={tools} onDone={() => setEditing(false)} />
      ) : (
        <>
          {agent.role === "outside" && agent.agui && (
            <Section
              title="AG-UI check"
              right={
                admin && (
                  <button
                    type="button"
                    disabled={checking}
                    onClick={async () => {
                      setChecking(true);
                      setError("");
                      try {
                        await api(`/admin/agents/${agent.id}/check`, { method: "POST" });
                      } catch (err) {
                        setError((err as Error).message);
                      } finally {
                        setChecking(false);
                      }
                    }}
                    className="ml-auto inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink disabled:opacity-60"
                  >
                    <RefreshCw size={12} className={cx(checking && "animate-spin")} />
                    {checking ? "Checking…" : "Run again"}
                  </button>
                )
              }
            >
              {check ? (
                <CheckResults check={check} />
              ) : (
                <div className="text-[12.5px] text-muted">Not checked yet. It can chat only.</div>
              )}
              {error && <div className="mt-2 text-[12.5px] text-red-700">{error}</div>}
            </Section>
          )}
          <Section
            title="Tools"
            right={<span className="tnum text-[12px] text-faint">{agent.tools.length}</span>}
          >
            <ToolChips names={agent.tools} tools={tools} />
            <div className="mt-2 flex flex-wrap gap-3 text-[11.5px] text-muted">
              {Object.entries(MODE).map(([k, m]) => (
                <span key={k} className="inline-flex items-center gap-1">
                  <span className={cx("h-2 w-2 rounded-full", DOT[k])} /> {m.label}
                </span>
              ))}
            </div>
          </Section>
          <Section title="Can hand work to">
            {agent.handoffTargets.length ? (
              <div className="flex flex-wrap gap-1.5">
                {agent.handoffTargets.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => openProfile(id)}
                    className="flex items-center gap-1.5 rounded-lg py-1 pr-2.5 pl-1 text-[12.5px] ring-1 ring-line hover:bg-sunken"
                  >
                    <AgentAvatar id={id} size={20} showStatus={false} /> {team[id]?.name ?? id}
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-[12.5px] text-muted">Nobody: it does its part and reports back.</div>
            )}
          </Section>
          {agent.instructions && (
            <Section title="Instructions">
              <p className="max-w-[68ch] whitespace-pre-wrap rounded-xl bg-sunken px-4 py-3 text-[13px] text-ink-soft leading-relaxed ring-1 ring-line ring-inset">
                {agent.instructions}
              </p>
            </Section>
          )}
          {!admin && <p className="mt-6 text-[12px] text-faint">Only admins can change agents.</p>}
        </>
      )}
    </div>
  );
}

export function AgentsView() {
  const agents = useStore((s) => Object.values(s.agents));
  const users = useStore((s) => s.users);
  const selected = useStore((s) => s.profile);
  const [tools, setTools] = useState<ToolRow[]>([]);
  const [adding, setAdding] = useState<"agent" | "outside" | null>(null);
  const admin = isAdmin(users);
  useEffect(() => {
    void api<ToolRow[]>("/tools").then(setTools);
  }, []);
  const sorted = useMemo(
    () =>
      [...agents].sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) || Number(a.role === "outside") - Number(b.role === "outside"),
      ),
    [agents],
  );
  const current = agents.find((a) => a.id === selected) ?? sorted[0];

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-panel shadow-panel">
      <header className="flex items-center gap-3 border-line border-b px-6 py-4">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-sunken text-muted ring-1 ring-line ring-inset">
          <Users size={17} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <h1 className="font-semibold text-[16px] tracking-[-0.015em]">Agents</h1>
          <div className="mt-0.5 truncate text-[12.5px] text-muted">
            Each agent has one job and only the tools for it. Agents built elsewhere join over AG-UI.
          </div>
        </div>
        {admin && (
          <div className="flex shrink-0 gap-1.5">
            <button type="button" className={secondary} onClick={() => setAdding("outside")}>
              <Bot size={14} /> Add an outside agent
            </button>
            <button type="button" className={primary} onClick={() => setAdding("agent")}>
              <Plus size={14} /> Add an agent
            </button>
          </div>
        )}
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Team" className="w-[290px] shrink-0 overflow-y-auto border-line border-r p-2">
          {sorted.map((a) => {
            const on = current?.id === a.id;
            const failed = a.role === "outside" && !a.agui?.check?.passed;
            return (
              <button
                key={a.id}
                type="button"
                aria-current={on}
                onClick={() => setState(() => ({ profile: a.id }))}
                className={cx(
                  "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left",
                  on ? "bg-sunken shadow-card ring-1 ring-line" : "hover:bg-sunken/70",
                )}
              >
                <AgentAvatar id={a.id} size={34} />
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-[13.5px]">{a.name}</span>
                    {a.role === "outside" &&
                      (failed ? (
                        <ShieldAlert size={13} className="shrink-0 text-amber-600" aria-label="Chat only" />
                      ) : (
                        <ShieldCheck size={13} className="shrink-0 text-emerald-600" aria-label="Checked" />
                      ))}
                  </div>
                  <div className="mt-0.5 truncate text-[12px] text-muted">{a.job}</div>
                </div>
                {on && <ArrowRight size={14} className="shrink-0 text-faint" />}
              </button>
            );
          })}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto">
          {current && <Profile agent={current} tools={tools} admin={admin} />}
        </div>
      </div>
      {adding === "outside" && <AddOutsideAgent onClose={() => setAdding(null)} />}
      {adding === "agent" && <AddAgent onClose={() => setAdding(null)} />}
    </div>
  );
}
