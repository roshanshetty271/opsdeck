import type { ApprovalRevision, Task } from "@opsdeck/shared";
import {
  AppWindow,
  Check,
  CircleCheck,
  Clock,
  FileText,
  Mail,
  MessageSquareText,
  Pencil,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { useState } from "react";
import { ApiError, api, getUser } from "../lib/api";
import { cx, duration, time, usd } from "../lib/format";
import { useStore } from "../lib/store";
import { AgentAvatar } from "./Avatar";

const STATE_STYLE: Record<string, { chip: string; dot: string }> = {
  queued: { chip: "bg-stone-100 text-stone-600 ring-stone-200", dot: "bg-stone-400" },
  running: { chip: "bg-emerald-50 text-emerald-800 ring-emerald-200/70", dot: "bg-emerald-500" },
  waiting: { chip: "bg-amber-50 text-amber-800 ring-amber-200/70", dot: "bg-amber-400" },
  done: { chip: "bg-stone-100 text-stone-600 ring-stone-200", dot: "bg-stone-400" },
  failed: { chip: "bg-red-50 text-red-700 ring-red-200/70", dot: "bg-red-500" },
  cancelled: { chip: "bg-stone-100 text-stone-500 ring-stone-200", dot: "bg-stone-300" },
};

const WAIT_LABEL: Record<string, string> = {
  approval: "Waiting for approval",
  child: "Waiting on a teammate",
  dependency: "Waiting on another task",
  person: "Waiting for an answer",
  reconcile: "Checking a write",
};

const STATE_LABEL: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  waiting: "Waiting",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** A task's own state, as a chip: "Waiting for approval", "Done", "Stopping"... */
export function TaskStateChip({ task: t }: { task: Task }) {
  const label =
    t.state === "waiting" && t.waitReason
      ? WAIT_LABEL[t.waitReason]
      : t.cancelRequested
        ? "Stopping"
        : STATE_LABEL[t.state];
  const style = STATE_STYLE[t.state] ?? STATE_STYLE.queued!;
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-medium text-[11px] ring-1 ring-inset",
        style.chip,
      )}
    >
      <span className={cx("h-1.5 w-1.5 rounded-full", style.dot, t.state === "running" && "pulse-dot")} />
      {label}
    </span>
  );
}

export function TaskCard({ taskId }: { taskId: string }) {
  const t = useStore((s) => s.tasks[taskId]);
  const agent = useStore((s) => (t ? s.agents[t.agentId] : undefined));
  const [busy, setBusy] = useState(false);
  if (!t) return <div className="font-mono text-[12px] text-faint">{taskId}</div>;
  const active = t.state === "queued" || t.state === "running" || t.state === "waiting";
  return (
    <div className="relative mt-1 flex max-w-lg items-center gap-3 overflow-hidden rounded-xl bg-white py-2.5 pr-2 pl-3 shadow-card ring-1 ring-line">
      <AgentAvatar id={t.agentId} size={28} showStatus={false} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="shrink-0 font-mono text-[11px] text-faint">{t.id}</span>
          <span className="truncate font-medium text-[13px]">{t.title}</span>
        </div>
        <div className="truncate text-[12px] text-muted">
          {t.outcome && !active ? t.outcome : `${agent?.name ?? t.agentId}`}
        </div>
      </div>
      <TaskStateChip task={t} />
      {active && (
        <button
          type="button"
          disabled={busy}
          title={`Cancel ${t.id}`}
          aria-label={`Cancel ${t.id}`}
          onClick={async () => {
            setBusy(true);
            await api(`/tasks/${t.id}/cancel`, { method: "POST", body: {} }).catch(() => undefined);
            setBusy(false);
          }}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-faint hover:bg-red-50 hover:text-red-700"
        >
          <X size={14} />
        </button>
      )}
      {t.state === "running" && (
        <span className="progress-run absolute inset-x-0 bottom-0 h-[2px] text-emerald-500" aria-hidden />
      )}
    </div>
  );
}

function formatValue(v: unknown): string {
  if (v && typeof v === "object" && "vin" in v) {
    const x = v as { year?: number; make?: string; model?: string; vin?: string };
    return `${x.year ?? ""} ${x.make ?? ""} ${x.model ?? ""} · VIN ${x.vin ?? ""}`.trim();
  }
  if (v && typeof v === "object") return Object.values(v).join(" ");
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2);
  return String(v);
}

function PayloadView({ tool, payload }: { tool: string; payload: Record<string, unknown> }) {
  if (tool === "send_email")
    return (
      <div className="overflow-hidden rounded-xl ring-1 ring-line">
        <div className="divide-y divide-line bg-sunken text-[12.5px]">
          <div className="flex gap-3 px-3.5 py-1.5">
            <span className="w-14 shrink-0 text-faint">To</span>
            <span className="truncate text-ink">{String(payload.to)}</span>
          </div>
          <div className="flex gap-3 px-3.5 py-1.5">
            <span className="w-14 shrink-0 text-faint">Subject</span>
            <span className="truncate font-medium text-ink">{String(payload.subject)}</span>
          </div>
        </div>
        <div className="whitespace-pre-wrap border-line border-t bg-white px-3.5 py-3 text-[13px] text-ink-soft leading-relaxed">
          {String(payload.body)}
        </div>
      </div>
    );
  if (tool === "send_sms")
    return (
      <div className="rounded-xl bg-sunken px-3.5 py-3 ring-1 ring-line ring-inset">
        <div className="mb-2 text-[12px] text-muted">
          Text to <span className="font-medium text-ink">{String(payload.to)}</span>
        </div>
        <div className="inline-block max-w-sm rounded-2xl rounded-bl-md bg-[#34c759] px-3 py-1.5 text-[13px] text-white shadow-card">
          {String(payload.body)}
        </div>
      </div>
    );
  return (
    <dl className="divide-y divide-line overflow-hidden rounded-xl text-[12.5px] ring-1 ring-line">
      {Object.entries(payload).map(([k, v]) => (
        <div key={k} className="flex gap-3 bg-white px-3.5 py-1.5 odd:bg-sunken/60">
          <dt className="w-44 shrink-0 text-muted first-letter:uppercase">{k.replace(/_/g, " ")}</dt>
          <dd className="tnum min-w-0 break-words font-mono text-[12px] text-ink">{formatValue(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

const field =
  "w-full rounded-lg bg-white px-3 py-2 text-[13px] ring-1 ring-line outline-none transition-shadow focus:ring-2 focus:ring-ink/80";

function EditForm({
  tool,
  rev,
  onSave,
  onCancel,
}: {
  tool: string;
  rev: ApprovalRevision;
  onSave: (p: Record<string, unknown>, note: string) => void;
  onCancel: () => void;
}) {
  const isMessage = tool === "send_email" || tool === "send_sms";
  const [body, setBody] = useState(String(rev.payload.body ?? ""));
  const [subject, setSubject] = useState(String(rev.payload.subject ?? ""));
  const [json, setJson] = useState(JSON.stringify(rev.payload, null, 2));
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="space-y-2 rounded-xl bg-sunken p-3 ring-1 ring-line ring-inset">
      {isMessage ? (
        <>
          {tool === "send_email" && (
            <input
              className={field}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              aria-label="Subject"
            />
          )}
          <textarea
            className={cx(field, "h-40 resize-y leading-relaxed")}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            aria-label="Message"
          />
        </>
      ) : (
        <textarea
          className={cx(field, "h-44 resize-y font-mono text-[12px]")}
          value={json}
          onChange={(e) => setJson(e.target.value)}
          aria-label="Payload"
        />
      )}
      <input
        className={cx(field, "text-[12.5px]")}
        placeholder="Why the edit? (optional, kept in the audit log)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        aria-label="Edit note"
      />
      {err && <div className="text-[12px] text-red-700">{err}</div>}
      <div className="flex gap-2 pt-0.5">
        <button
          type="button"
          className="rounded-lg bg-ink px-3 py-1.5 font-medium text-[12.5px] text-white shadow-card hover:bg-ink-soft"
          onClick={() => {
            try {
              const p = isMessage
                ? { ...rev.payload, body, ...(tool === "send_email" ? { subject } : {}) }
                : JSON.parse(json);
              onSave(p, note);
            } catch {
              setErr("That isn't valid JSON.");
            }
          }}
        >
          Save as revision {rev.revision + 1}
        </button>
        <button
          type="button"
          className="rounded-lg px-3 py-1.5 text-[12.5px] text-muted hover:bg-white hover:text-ink"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

const TOOL_ICON: Record<string, typeof Mail> = {
  send_email: Mail,
  send_sms: MessageSquareText,
};

export function ApprovalCard({ approvalId }: { approvalId: string }) {
  const a = useStore((s) => s.approvals[approvalId]);
  const revs = useStore((s) => s.revisions[approvalId] ?? []);
  const users = useStore((s) => s.users);
  const me = users.find((u) => u.id === getUser());
  const [shown, setShown] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!a) return null;
  const latest = revs.at(-1);
  const rev = revs.find((r) => r.revision === (shown ?? a.latestRevision)) ?? latest;
  if (!rev) return null;
  const isStaleView = rev.revision !== a.latestRevision;
  const rank = { viewer: 0, operator: 1, approver: 2, admin: 3 } as const;
  const canApprove = me && rank[me.role] >= rank[a.minApproverRole];
  const pending = a.status === "pending";
  const ToolIcon = TOOL_ICON[a.tool] ?? (a.tool.startsWith("portal") ? AppWindow : FileText);

  const decide = async (body: unknown) => {
    setBusy(true);
    setError("");
    try {
      await api(`/approvals/${a.id}/decision`, { body });
      setEditing(false);
      setRejecting(false);
      setShown(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const status =
    a.status === "pending"
      ? { text: `Needs ${a.minApproverRole}`, cls: "bg-amber-100 text-amber-900 ring-amber-300/60" }
      : a.status === "approved"
        ? { text: "Approved · queued", cls: "bg-emerald-50 text-emerald-800 ring-emerald-200/70" }
        : a.status === "executed"
          ? { text: "Done", cls: "bg-emerald-50 text-emerald-800 ring-emerald-200/70" }
          : a.status === "rejected"
            ? { text: "Rejected", cls: "bg-red-50 text-red-700 ring-red-200/70" }
            : { text: "Invalidated", cls: "bg-stone-100 text-stone-600 ring-stone-200" };

  return (
    <div
      id={`approval-${approvalId}`}
      className={cx(
        "mt-1.5 max-w-xl scroll-mt-6 overflow-hidden rounded-2xl bg-white",
        pending
          ? "shadow-[0_0_0_1px_rgb(245_158_11/0.45),0_0_0_5px_rgb(251_191_36/0.12),0_10px_30px_-12px_rgb(120_80_10/0.25)]"
          : "shadow-card ring-1 ring-line",
      )}
    >
      <div
        className={cx(
          "flex items-center gap-2.5 px-4 py-2.5",
          pending ? "bg-gradient-to-b from-amber-50 to-amber-50/30" : "border-line border-b",
        )}
      >
        <span
          className={cx(
            "grid h-7 w-7 shrink-0 place-items-center rounded-lg",
            pending ? "bg-amber-400 text-amber-950" : "bg-sunken text-muted ring-1 ring-line ring-inset",
          )}
        >
          {pending ? <ShieldAlert size={15} /> : <ToolIcon size={14} />}
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <div className={cx("font-medium text-[11px]", pending ? "text-amber-800" : "text-faint")}>
            {pending ? "Approval needed" : "Approval"} · <span className="font-mono">{a.tool}</span>
          </div>
          <div className="line-clamp-2 font-semibold text-[13.5px] leading-snug" title={a.summary}>
            {a.summary}
          </div>
        </div>
        <span
          className={cx(
            "shrink-0 rounded-md px-1.5 py-0.5 font-medium text-[11px] capitalize ring-1 ring-inset",
            status.cls,
          )}
        >
          {status.text}
        </span>
      </div>
      <div className="space-y-3 px-4 pt-3 pb-3.5">
        {revs.length > 1 && (
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] text-faint">Revisions</span>
            <div className="inline-flex rounded-lg bg-sunken p-0.5 ring-1 ring-line ring-inset">
              {revs.map((r) => (
                <button
                  type="button"
                  key={r.revision}
                  onClick={() => setShown(r.revision)}
                  className={cx(
                    "tnum rounded-md px-2 py-0.5 text-[11.5px]",
                    r.revision === rev.revision
                      ? "bg-white font-medium text-ink shadow-card"
                      : "text-muted hover:text-ink",
                  )}
                  title={`${r.editedBy.kind === "agent" ? "Proposed by the agent" : `Edited by ${users.find((u) => u.id === r.editedBy.id)?.name ?? r.editedBy.id}`} at ${time(r.createdAt)}${r.note ? `: ${r.note}` : ""}`}
                >
                  v{r.revision}
                  {r.editedBy.kind !== "agent" && <Pencil size={9} className="ml-1 inline -translate-y-px" />}
                </button>
              ))}
            </div>
          </div>
        )}
        {isStaleView && pending && (
          <div className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-900 ring-1 ring-amber-200/70 ring-inset">
            You're viewing revision {rev.revision}. Revision {a.latestRevision} is the latest; only it can be
            approved.
          </div>
        )}
        {editing ? (
          <EditForm
            tool={a.tool}
            rev={rev}
            onCancel={() => setEditing(false)}
            onSave={(payload, note) =>
              decide({ action: "edit", baseRevision: a.latestRevision, payload, note: note || undefined })
            }
          />
        ) : (
          <PayloadView tool={a.tool} payload={rev.payload} />
        )}
        {a.verify && pending && (
          <div className="flex items-start gap-1.5 text-[11.5px] text-muted leading-relaxed">
            <ShieldCheck size={13} className="mt-px shrink-0 text-faint" />
            <span>
              Checked again right before it runs:{" "}
              {Object.entries(a.verify)
                .map(([k, v]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()} ${v}`)
                .join(", ")}
            </span>
          </div>
        )}
        {a.invalidation && (
          <div className="rounded-lg bg-stone-100 px-3 py-2 text-[12px] text-stone-700">
            Invalidated: {a.invalidation.detail}
          </div>
        )}
        {a.decision && (
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-muted">
            {a.decision.action === "approve" ? (
              <CircleCheck size={13} className="text-emerald-600" />
            ) : (
              <X size={13} className="text-red-600" />
            )}
            <span>
              {a.decision.action === "approve" ? "Approved" : "Rejected"} by{" "}
              <b className="font-medium text-ink-soft">
                {users.find((u) => u.id === a.decision!.by)?.name ?? a.decision.by}
              </b>{" "}
              at {time(a.decision.at)}
            </span>
            {a.decision.action === "approve" && (
              <span className="rounded bg-sunken px-1.5 py-px font-mono text-[10.5px] ring-1 ring-line ring-inset">
                v{a.decision.revision} · {a.decision.hash.slice(0, 8)}
              </span>
            )}
            {a.decision.reason && <span>· "{a.decision.reason}"</span>}
          </div>
        )}
        {error && (
          <div className="rounded-lg bg-red-50 px-3 py-2 text-[12px] text-red-800 ring-1 ring-red-200/70 ring-inset">
            {error}
          </div>
        )}
        {pending && !editing && (
          <div className="flex flex-wrap items-center gap-2 border-line border-t pt-3">
            {rejecting ? (
              <>
                <input
                  className={cx(field, "min-w-0 flex-1 py-1.5 text-[12.5px]")}
                  placeholder="Reason for rejecting"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && reason.trim() && !busy) decide({ action: "reject", reason });
                    if (e.key === "Escape") setRejecting(false);
                  }}
                  aria-label="Reason for rejecting"
                  // biome-ignore lint/a11y/noAutofocus: the person just chose to reject; the reason is the next thing they type
                  autoFocus
                />
                <button
                  type="button"
                  disabled={!reason || busy}
                  onClick={() => decide({ action: "reject", reason })}
                  className="rounded-lg bg-red-600 px-3 py-1.5 font-medium text-[12.5px] text-white shadow-card hover:bg-red-700 disabled:opacity-40"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={() => setRejecting(false)}
                  className="rounded-lg px-2.5 py-1.5 text-[12.5px] text-muted hover:bg-sunken hover:text-ink"
                >
                  Back
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!canApprove || busy || isStaleView}
                  onClick={() => decide({ action: "approve", revision: rev.revision, hash: rev.hash })}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-ink py-1.5 pr-3 pl-2.5 font-medium text-[12.5px] text-white shadow-card hover:bg-ink-soft disabled:bg-stone-300 disabled:shadow-none"
                >
                  <Check size={14} style={{ strokeWidth: 2.25 }} /> Approve v{rev.revision}
                </button>
                <button
                  type="button"
                  disabled={busy || !me || me.role === "viewer"}
                  onClick={() => setEditing(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12.5px] shadow-card ring-1 ring-line hover:bg-sunken disabled:opacity-40"
                >
                  <Pencil size={13} /> Edit
                </button>
                <button
                  type="button"
                  disabled={!canApprove || busy}
                  onClick={() => setRejecting(true)}
                  className="rounded-lg px-2.5 py-1.5 text-[12.5px] text-muted hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                >
                  Reject
                </button>
                <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-faint">
                  <Clock size={11} /> Expires in {duration(Date.parse(a.expiresAt) - Date.now())}
                </span>
                {!canApprove && (
                  <div className="w-full text-[11.5px] text-muted">
                    You're signed in as <span className="capitalize">{me?.role}</span>; this needs{" "}
                    <span className="capitalize">{a.minApproverRole}</span>. Switch user at the bottom left.
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function ReceiptCard({ receiptId }: { receiptId: string }) {
  const r = useStore((s) => s.receipts[receiptId]);
  if (!r) return null;
  const stats: [string, string | number][] = [
    ["Systems", r.systems.length],
    [r.approvals === 1 ? "Approval" : "Approvals", r.approvals],
    ["Handoffs", r.handoffs],
    ["Model calls", r.modelCalls],
    ["Time", duration(r.durationMs)],
  ];
  return (
    <div className="mt-1.5 max-w-xl overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-line">
      <div className="relative overflow-hidden px-4 pt-3.5 pb-3">
        <div className="pointer-events-none absolute -top-16 -right-10 h-40 w-40 rounded-full bg-emerald-100/60 blur-2xl" />
        <div className="relative flex items-center gap-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-500 text-white shadow-card">
            <Check size={15} style={{ strokeWidth: 2.5 }} />
          </span>
          <div className="leading-tight">
            <div className="font-medium text-[11px] text-emerald-700">Case closed</div>
            <div className="font-semibold text-[13.5px]">Receipt{r.caseId && ` · ${r.caseId}`}</div>
          </div>
          {r.mock && (
            <span className="ml-auto rounded-md bg-sunken px-1.5 py-0.5 font-medium text-[10.5px] text-muted ring-1 ring-line ring-inset">
              Mock mode
            </span>
          )}
        </div>
      </div>
      <div className="grid grid-cols-5 divide-x divide-line border-line border-y">
        {stats.map(([label, value]) => (
          <div key={label} className="px-3 py-2.5">
            <div className="tnum font-semibold text-[19px] tracking-[-0.02em]">{value}</div>
            <div className="text-[11px] text-muted">{label}</div>
          </div>
        ))}
      </div>
      <div className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap gap-1">
          {r.systems.map((s) => (
            <span
              key={s}
              className="rounded-md bg-sunken px-1.5 py-0.5 text-[11px] text-ink-soft ring-1 ring-line ring-inset"
            >
              {s}
            </span>
          ))}
        </div>
        <div className="tnum font-mono text-[11px] text-muted leading-relaxed">
          {r.writes} writes · {r.tokens.input.toLocaleString()} in ({r.tokens.cachedInput.toLocaleString()}{" "}
          cached) · {r.tokens.output.toLocaleString()} out · model {usd(r.modelCostUsd)}
          {r.externalCostUsd > 0 && ` · outside ${usd(r.externalCostUsd)}`}
          {r.mock && <span className="font-sans"> · costs are illustrative</span>}
        </div>
      </div>
    </div>
  );
}
