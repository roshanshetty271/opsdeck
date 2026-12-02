import type { ApprovalRevision } from "@opsdeck/shared";
import { Check, Clock, History, Pencil, Receipt as ReceiptIcon, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { ApiError, api, getUser } from "../lib/api";
import { cx, duration, time, usd } from "../lib/format";
import { useStore } from "../lib/store";
import { AgentAvatar } from "./Avatar";

const STATE_STYLE: Record<string, string> = {
  queued: "bg-stone-100 text-stone-600",
  running: "bg-emerald-50 text-emerald-700",
  waiting: "bg-amber-50 text-amber-800",
  done: "bg-stone-100 text-stone-500",
  failed: "bg-red-50 text-red-700",
  cancelled: "bg-stone-100 text-stone-500",
};

const WAIT_LABEL: Record<string, string> = {
  approval: "waiting for approval",
  child: "waiting on a teammate",
  dependency: "waiting on another task",
  person: "waiting for an answer",
  reconcile: "checking a write",
};

export function TaskCard({ taskId }: { taskId: string }) {
  const t = useStore((s) => s.tasks[taskId]);
  const agent = useStore((s) => (t ? s.agents[t.agentId] : undefined));
  const [busy, setBusy] = useState(false);
  if (!t) return <div className="text-[12px] text-faint">{taskId}</div>;
  const active = t.state === "queued" || t.state === "running" || t.state === "waiting";
  const label =
    t.state === "waiting" && t.waitReason
      ? WAIT_LABEL[t.waitReason]
      : t.cancelRequested
        ? "stopping"
        : t.state;
  return (
    <div className="mt-1 flex max-w-md items-center gap-2.5 rounded-xl border border-line bg-white px-3 py-2">
      <AgentAvatar id={t.agentId} size={22} showStatus={false} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[11.5px] text-muted">{t.id}</span>
          <span className="truncate font-medium text-[13px]">{t.title}</span>
        </div>
        {t.outcome && !active && <div className="truncate text-[12px] text-muted">{t.outcome}</div>}
      </div>
      <span
        className={cx(
          "shrink-0 rounded-full px-2 py-0.5 font-medium text-[11px]",
          STATE_STYLE[t.state],
          t.state === "running" && "pulse-dot",
        )}
      >
        {label}
      </span>
      {active && (
        <button
          type="button"
          disabled={busy}
          title={`Cancel ${t.id}`}
          onClick={async () => {
            setBusy(true);
            await api(`/tasks/${t.id}/cancel`, { method: "POST", body: {} }).catch(() => undefined);
            setBusy(false);
          }}
          className="shrink-0 rounded-md p-1 text-faint hover:bg-stone-100 hover:text-red-700"
        >
          <X size={14} />
        </button>
      )}
      <span className="sr-only">{agent?.name}</span>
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
      <div className="space-y-1 text-[13px]">
        <div className="text-muted">
          To <span className="text-ink">{String(payload.to)}</span>
        </div>
        <div className="font-medium">{String(payload.subject)}</div>
        <div className="whitespace-pre-wrap rounded-lg bg-stone-50 px-3 py-2 text-[13px] leading-relaxed">
          {String(payload.body)}
        </div>
      </div>
    );
  if (tool === "send_sms")
    return (
      <div className="space-y-1 text-[13px]">
        <div className="text-muted">
          Text to <span className="text-ink">{String(payload.to)}</span>
        </div>
        <div className="inline-block max-w-sm rounded-2xl rounded-bl-sm bg-emerald-500 px-3 py-1.5 text-white">
          {String(payload.body)}
        </div>
      </div>
    );
  return (
    <table className="w-full text-[12.5px]">
      <tbody>
        {Object.entries(payload).map(([k, v]) => (
          <tr key={k} className="border-line border-b last:border-0">
            <td className="py-1 pr-3 align-top text-muted">{k.replace(/_/g, " ")}</td>
            <td className="py-1 font-mono text-[12px]">{formatValue(v)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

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
    <div className="space-y-2">
      {isMessage ? (
        <>
          {tool === "send_email" && (
            <input
              className="w-full rounded-lg border border-line px-2.5 py-1.5 text-[13px]"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              aria-label="Subject"
            />
          )}
          <textarea
            className="h-36 w-full rounded-lg border border-line px-2.5 py-2 text-[13px] leading-relaxed"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            aria-label="Message"
          />
        </>
      ) : (
        <textarea
          className="h-40 w-full rounded-lg border border-line px-2.5 py-2 font-mono text-[12px]"
          value={json}
          onChange={(e) => setJson(e.target.value)}
          aria-label="Payload"
        />
      )}
      <input
        className="w-full rounded-lg border border-line px-2.5 py-1.5 text-[12.5px]"
        placeholder="Why the edit? (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {err && <div className="text-[12px] text-red-700">{err}</div>}
      <div className="flex gap-2">
        <button
          type="button"
          className="rounded-lg bg-ink px-3 py-1.5 font-medium text-[12.5px] text-white"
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
          className="rounded-lg px-3 py-1.5 text-[12.5px] text-muted hover:bg-stone-100"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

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
      ? { text: `Needs ${a.minApproverRole}`, cls: "bg-amber-50 text-amber-800" }
      : a.status === "approved"
        ? { text: "Approved, queued", cls: "bg-emerald-50 text-emerald-700" }
        : a.status === "executed"
          ? { text: "Done", cls: "bg-emerald-50 text-emerald-700" }
          : a.status === "rejected"
            ? { text: "Rejected", cls: "bg-red-50 text-red-700" }
            : { text: "Invalidated", cls: "bg-stone-100 text-stone-600" };

  return (
    <div
      className={cx(
        "mt-1 max-w-xl overflow-hidden rounded-xl border bg-white",
        pending ? "border-amber-300 shadow-[0_0_0_3px_rgba(251,191,36,0.12)]" : "border-line",
      )}
    >
      <div className="flex items-center gap-2 border-line border-b px-3.5 py-2">
        <ShieldCheck size={15} className={pending ? "text-amber-600" : "text-faint"} />
        <span className="font-medium text-[13px]">{a.summary}</span>
        <span className={cx("ml-auto shrink-0 rounded-full px-2 py-0.5 font-medium text-[11px]", status.cls)}>
          {status.text}
        </span>
      </div>
      <div className="space-y-2.5 px-3.5 py-3">
        {revs.length > 1 && (
          <div className="flex items-center gap-1 text-[11.5px] text-muted">
            <History size={12} />
            {revs.map((r) => (
              <button
                type="button"
                key={r.revision}
                onClick={() => setShown(r.revision)}
                className={cx(
                  "rounded px-1.5 py-0.5",
                  r.revision === rev.revision ? "bg-stone-800 text-white" : "hover:bg-stone-100",
                )}
                title={`${r.editedBy.kind === "agent" ? "Proposed by the agent" : `Edited by ${users.find((u) => u.id === r.editedBy.id)?.name ?? r.editedBy.id}`} at ${time(r.createdAt)}${r.note ? `: ${r.note}` : ""}`}
              >
                rev {r.revision}
              </button>
            ))}
          </div>
        )}
        {isStaleView && pending && (
          <div className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900">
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
          <div className="text-[11.5px] text-muted">
            Checked again before it runs:{" "}
            {Object.entries(a.verify)
              .map(([k, v]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()} ${v}`)
              .join(", ")}
          </div>
        )}
        {a.invalidation && (
          <div className="rounded-lg bg-stone-50 px-2.5 py-1.5 text-[12px] text-stone-700">
            Invalidated: {a.invalidation.detail}
          </div>
        )}
        {a.decision && (
          <div className="text-[11.5px] text-muted">
            {a.decision.action === "approve" ? "Approved" : "Rejected"} by{" "}
            {users.find((u) => u.id === a.decision!.by)?.name ?? a.decision.by} at {time(a.decision.at)}
            {a.decision.action === "approve" &&
              ` · revision ${a.decision.revision} · ${a.decision.hash.slice(0, 8)}`}
            {a.decision.reason && ` · "${a.decision.reason}"`}
          </div>
        )}
        {error && <div className="rounded-lg bg-red-50 px-2.5 py-1.5 text-[12px] text-red-800">{error}</div>}
        {pending && !editing && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {rejecting ? (
              <>
                <input
                  className="min-w-0 flex-1 rounded-lg border border-line px-2.5 py-1.5 text-[12.5px]"
                  placeholder="Reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <button
                  type="button"
                  disabled={!reason || busy}
                  onClick={() => decide({ action: "reject", reason })}
                  className="rounded-lg bg-red-700 px-3 py-1.5 font-medium text-[12.5px] text-white disabled:opacity-40"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={() => setRejecting(false)}
                  className="rounded-lg px-2 py-1.5 text-[12.5px] text-muted hover:bg-stone-100"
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
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-[12.5px] text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  <Check size={14} /> Approve revision {rev.revision}
                </button>
                <button
                  type="button"
                  disabled={busy || !me || me.role === "viewer"}
                  onClick={() => setEditing(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12.5px] hover:bg-stone-50 disabled:opacity-40"
                >
                  <Pencil size={13} /> Edit
                </button>
                <button
                  type="button"
                  disabled={!canApprove || busy}
                  onClick={() => setRejecting(true)}
                  className="rounded-lg px-3 py-1.5 text-[12.5px] text-muted hover:bg-stone-100 disabled:opacity-40"
                >
                  Reject
                </button>
                {!canApprove && (
                  <span className="text-[11.5px] text-muted">
                    You're {me?.role}; this needs {a.minApproverRole}.
                  </span>
                )}
                <span className="ml-auto flex items-center gap-1 text-[11px] text-faint">
                  <Clock size={11} /> expires in {duration(Date.parse(a.expiresAt) - Date.now())}
                </span>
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
  const stat = (label: string, value: string | number) => (
    <div>
      <div className="font-semibold text-[15px]">{value}</div>
      <div className="text-[11px] text-muted">{label}</div>
    </div>
  );
  return (
    <div className="mt-1 max-w-xl rounded-xl border border-line bg-gradient-to-b from-white to-stone-50 px-4 py-3">
      <div className="mb-2 flex items-center gap-2 font-medium text-[13px]">
        <ReceiptIcon size={15} className="text-accent" /> Receipt {r.caseId && `· ${r.caseId}`}
        <span className="ml-auto text-[11px] text-muted">{r.systems.join(" · ")}</span>
      </div>
      <div className="grid grid-cols-5 gap-3">
        {stat("systems", r.systems.length)}
        {stat(r.approvals === 1 ? "approval" : "approvals", r.approvals)}
        {stat("handoffs", r.handoffs)}
        {stat("model calls", r.modelCalls)}
        {stat("time", duration(r.durationMs))}
      </div>
      <div className="mt-2 border-line border-t pt-2 text-[11.5px] text-muted">
        {r.writes} writes · {r.tokens.input.toLocaleString()} input tokens (
        {r.tokens.cachedInput.toLocaleString()} cached) · {r.tokens.output.toLocaleString()} output · model
        cost {usd(r.modelCostUsd)}
        {r.externalCostUsd > 0 && ` · outside costs ${usd(r.externalCostUsd)}`}
        {r.mock && " · mock mode: costs are illustrative"}
      </div>
    </div>
  );
}
