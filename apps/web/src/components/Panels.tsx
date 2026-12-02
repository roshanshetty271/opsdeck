import type { NeedsYouItem } from "@opsdeck/shared";
import { Bell, Check, Mail, MessageSquareText, Send, ShieldCheck, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "../lib/api";
import { ago, cx, time } from "../lib/format";
import { openChat, useStore } from "../lib/store";
import { AgentAvatar } from "./Avatar";

function Modal({
  title,
  onClose,
  children,
  width = 480,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click closes; Escape is handled above
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/25 p-4" onMouseDown={onClose}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: stops backdrop clicks from closing the dialog */}
      <div
        className="fade-in max-h-[85vh] w-full overflow-y-auto rounded-2xl bg-white shadow-2xl"
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-line border-b px-5 py-3">
          <span className="font-semibold text-[15px]">{title}</span>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded p-1 text-faint hover:bg-stone-100 hover:text-ink"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function NewGroup({ onClose }: { onClose: () => void }) {
  const agents = useStore((s) => Object.values(s.agents));
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const ok = title.trim() && picked.length >= 2 && picked.length <= 6;
  return (
    <Modal title="New group chat" onClose={onClose}>
      <label className="block font-medium text-[12.5px] text-muted" htmlFor="group-title">
        Name
      </label>
      <input
        id="group-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Renewals"
        className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-[14px]"
      />
      <div className="mt-4 mb-1 font-medium text-[12.5px] text-muted">Agents (two to six)</div>
      <div className="space-y-1">
        {agents.map((a) => {
          const on = picked.includes(a.id);
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setPicked(on ? picked.filter((x) => x !== a.id) : [...picked, a.id])}
              className={cx(
                "flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left",
                on ? "border-accent bg-accent-soft" : "border-line hover:bg-stone-50",
              )}
            >
              <AgentAvatar id={a.id} size={28} showStatus={false} />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-[13.5px]">{a.name}</div>
                <div className="truncate text-[12px] text-muted">{a.job}</div>
              </div>
              {on && <Check size={16} className="text-accent" />}
            </button>
          );
        })}
      </div>
      {error && <div className="mt-2 text-[12.5px] text-red-700">{error}</div>}
      <button
        type="button"
        disabled={!ok}
        onClick={async () => {
          try {
            const chat = await api<{ id: string }>("/chats", {
              body: { title: title.trim(), agentIds: picked },
            });
            onClose();
            setTimeout(() => void openChat(chat.id), 150);
          } catch (e) {
            setError((e as Error).message);
          }
        }}
        className="mt-4 w-full rounded-lg bg-ink py-2 font-medium text-[13.5px] text-white disabled:opacity-30"
      >
        Start group chat
      </button>
    </Modal>
  );
}

function NeedsItem({ item, onDone }: { item: NeedsYouItem; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const answer = async (body: unknown) => {
    setBusy(true);
    await api(`/needs-you/${item.id}/answer`, { body }).catch(() => undefined);
    setBusy(false);
  };
  if (item.kind === "approval")
    return (
      <button
        type="button"
        onClick={() => {
          void openChat(item.chatId);
          onDone();
        }}
        className="flex w-full items-start gap-2.5 rounded-xl border border-line px-3 py-2.5 text-left hover:bg-stone-50"
      >
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-amber-600" />
        <div className="min-w-0 flex-1">
          <div className="font-medium text-[13.5px]">{item.summary}</div>
          <div className="text-[12px] text-muted">
            Approval {item.approvalId} · {ago(item.createdAt)} ago · open the chat to review
          </div>
        </div>
      </button>
    );
  if (item.kind === "which_case")
    return (
      <div className="rounded-xl border border-line px-3 py-2.5">
        <div className="font-medium text-[13.5px]">Which case is this for?</div>
        <div className="mt-0.5 text-[12.5px] text-muted">
          {item.from}: "{item.preview}"
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {item.candidates.map((c) => (
            <button
              key={c.caseId}
              type="button"
              disabled={busy}
              onClick={() => answer({ caseId: c.caseId })}
              className={cx(
                "rounded-lg border px-2.5 py-1 text-[12.5px]",
                c.caseId === item.suggested ? "border-accent bg-accent-soft" : "border-line",
              )}
            >
              {c.caseId} {c.title}
              {c.caseId === item.suggested && " (Lead's pick)"}
            </button>
          ))}
          <button
            type="button"
            disabled={busy}
            onClick={() => answer({ caseId: "new" })}
            className="rounded-lg border border-line px-2.5 py-1 text-[12.5px]"
          >
            New case
          </button>
        </div>
      </div>
    );
  if (item.kind === "did_it_go_through")
    return (
      <div className="rounded-xl border border-line px-3 py-2.5">
        <div className="font-medium text-[13.5px]">Did this go through?</div>
        <div className="mt-0.5 text-[12.5px] text-muted">
          {item.summary} ({item.taskId}). OpsDeck couldn't confirm it and won't retry on its own.
        </div>
        <div className="mt-2 flex gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => answer({ wentThrough: true })}
            className="rounded-lg bg-emerald-600 px-3 py-1 text-[12.5px] text-white"
          >
            Yes, it went through
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => answer({ wentThrough: false })}
            className="rounded-lg border border-line px-3 py-1 text-[12.5px]"
          >
            No
          </button>
        </div>
      </div>
    );
  return (
    <div className="rounded-xl border border-line px-3 py-2.5 text-[13.5px]">
      {item.text} <span className="text-muted">({item.taskId})</span>
    </div>
  );
}

export function NeedsYouPanel({ onClose }: { onClose: () => void }) {
  const items = useStore((s) => s.needsYou);
  return (
    <Modal title="Needs you" onClose={onClose} width={560}>
      {items.length === 0 ? (
        <div className="py-8 text-center text-muted">
          <Bell className="mx-auto mb-2 text-faint" />
          Nothing is waiting on you.
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((i) => (
            <NeedsItem key={i.id} item={i} onDone={onClose} />
          ))}
        </div>
      )}
    </Modal>
  );
}

/** A demo prop: the presenter plays the customers from here. */
export function CustomerPhone({ onClose }: { onClose: () => void }) {
  const [customers, setCustomers] = useState<{ id: string; name: string; phone: string; email: string }[]>(
    [],
  );
  const [who, setWho] = useState("CU-1002");
  const [mode, setMode] = useState<"text" | "email">("text");
  const [texts, setTexts] = useState<{ id: string; direction: "in" | "out"; body: string; at: string }[]>([]);
  const [draft, setDraft] = useState("");
  const [subject, setSubject] = useState("");
  const tick = useStore((s) => s.lastSeq);
  const c = customers.find((x) => x.id === who);

  useEffect(() => {
    void api<typeof customers>("/demo/customers").then(setCustomers);
  }, []);
  useEffect(() => {
    if (c && tick >= 0)
      void api<typeof texts>(`/demo/customer/${encodeURIComponent(c.phone)}/texts`).then(setTexts);
  }, [c, tick]);

  const send = async () => {
    if (!c || !draft.trim()) return;
    if (mode === "text") await api("/demo/customer/text", { body: { from: c.phone, body: draft } });
    else
      await api("/demo/customer/email", {
        body: { from: c.email, subject: subject || "Question", body: draft },
      });
    setDraft("");
    setSubject("");
  };

  return (
    <div className="slide-in fixed right-5 bottom-5 z-30 flex h-[600px] w-[320px] flex-col overflow-hidden rounded-[36px] border-[10px] border-stone-900 bg-white shadow-2xl">
      <div className="flex items-center gap-2 bg-stone-50 px-4 pt-3 pb-2">
        <select
          aria-label="Customer"
          value={who}
          onChange={(e) => setWho(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-line bg-white px-1.5 py-1 text-[12.5px]"
        >
          {customers.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-faint hover:text-ink"
          aria-label="Close phone"
        >
          <X size={15} />
        </button>
      </div>
      <div className="flex border-line border-b text-[12px]">
        {(["text", "email"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={cx(
              "flex flex-1 items-center justify-center gap-1 py-1.5",
              mode === m ? "border-ink border-b-2 font-medium" : "text-muted",
            )}
          >
            {m === "text" ? <MessageSquareText size={12} /> : <Mail size={12} />}{" "}
            {m === "text" ? "Messages" : "Email the agency"}
          </button>
        ))}
      </div>
      <div className="flex-1 space-y-1.5 overflow-y-auto bg-white px-3 py-3">
        {mode === "text" ? (
          texts.length ? (
            texts.map((t) => (
              <div key={t.id} className={cx("flex", t.direction === "in" ? "justify-end" : "justify-start")}>
                <div
                  className={cx(
                    "max-w-[80%] rounded-2xl px-3 py-1.5 text-[13px]",
                    t.direction === "in"
                      ? "rounded-br-sm bg-blue-500 text-white"
                      : "rounded-bl-sm bg-stone-100",
                  )}
                >
                  {t.body}
                  <div
                    className={cx(
                      "mt-0.5 text-[10px]",
                      t.direction === "in" ? "text-blue-100" : "text-faint",
                    )}
                  >
                    {time(t.at)}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="pt-16 text-center text-[12.5px] text-faint">No texts with the agency yet.</div>
          )
        ) : (
          <div className="space-y-2">
            <div className="text-[12px] text-muted">From {c?.email}</div>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              className="w-full rounded-lg border border-line px-2.5 py-1.5 text-[13px]"
            />
          </div>
        )}
      </div>
      <div className="flex items-end gap-1.5 border-line border-t px-2.5 py-2">
        <textarea
          rows={mode === "email" ? 4 : 1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={mode === "text" ? "Text message" : "Write an email"}
          className="min-w-0 flex-1 resize-none rounded-2xl border border-line px-3 py-1.5 text-[13px] outline-none"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={!draft.trim()}
          className="rounded-full bg-blue-500 p-2 text-white disabled:opacity-30"
          aria-label="Send"
        >
          <Send size={14} />
        </button>
      </div>
    </div>
  );
}

interface AuditEntry {
  id: number;
  at: string;
  actor: { kind: string; id?: string };
  action: string;
  tool: string | null;
  taskId: string | null;
  detail: Record<string, unknown>;
  hash: string;
}

export function AuditView() {
  const [data, setData] = useState<{ entries: AuditEntry[]; brokenAt: number | null } | null>(null);
  const tick = useStore((s) => Math.floor(s.lastSeq / 10));
  const agents = useStore((s) => s.agents);
  const users = useStore((s) => s.users);
  useEffect(() => {
    if (tick >= 0) void api<typeof data>("/audit").then(setData);
  }, [tick]);
  const actor = (a: AuditEntry["actor"]) =>
    a.kind === "agent"
      ? (agents[a.id ?? ""]?.name ?? a.id)
      : a.kind === "user"
        ? (users.find((u) => u.id === a.id)?.name ?? a.id)
        : "OpsDeck";
  return (
    <div className="flex h-full flex-1 flex-col bg-panel">
      <header className="flex items-center gap-3 border-line border-b px-5 py-3">
        <span className="font-semibold text-[15px]">Audit log</span>
        {data && (
          <span
            className={cx(
              "rounded-full px-2 py-0.5 font-medium text-[11.5px]",
              data.brokenAt === null ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700",
            )}
          >
            {data.brokenAt === null ? "Hash chain intact" : `Chain broken at #${data.brokenAt}`}
          </span>
        )}
        <span className="ml-auto text-[12px] text-muted">
          Append-only. Every proposal, decision, dispatch and result.
        </span>
      </header>
      <div className="flex-1 overflow-y-auto">
        <table className="w-full text-[12.5px]">
          <thead className="sticky top-0 bg-stone-50 text-left text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Time</th>
              <th className="px-2 py-2 font-medium">Who</th>
              <th className="px-2 py-2 font-medium">What</th>
              <th className="px-2 py-2 font-medium">Tool</th>
              <th className="px-2 py-2 font-medium">Task</th>
              <th className="px-2 py-2 font-medium">Detail</th>
              <th className="px-4 py-2 font-medium">Hash</th>
            </tr>
          </thead>
          <tbody>
            {data?.entries.map((e) => (
              <tr key={e.id} className="border-line border-b align-top">
                <td className="whitespace-nowrap px-4 py-1.5 text-muted">{time(e.at)}</td>
                <td className="whitespace-nowrap px-2 py-1.5">{actor(e.actor)}</td>
                <td className="whitespace-nowrap px-2 py-1.5 font-medium">{e.action}</td>
                <td className="px-2 py-1.5 font-mono text-[11.5px]">{e.tool ?? ""}</td>
                <td className="px-2 py-1.5 font-mono text-[11.5px]">{e.taskId ?? ""}</td>
                <td
                  className="max-w-md truncate px-2 py-1.5 font-mono text-[11px] text-muted"
                  title={JSON.stringify(e.detail)}
                >
                  {JSON.stringify(e.detail)}
                </td>
                <td className="px-4 py-1.5 font-mono text-[11px] text-faint">{e.hash.slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface ToolRow {
  name: string;
  server: string;
  description: string;
  declared?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  policy: {
    mode: string;
    risk: string;
    reviewStatus: string;
    minApproverRole: string;
    protection: string | null;
    conditions: unknown[];
  } | null;
}

export function ToolsView() {
  const [tools, setTools] = useState<ToolRow[]>([]);
  useEffect(() => {
    void api<ToolRow[]>("/tools").then(setTools);
  }, []);
  const servers = [...new Set(tools.map((t) => t.server))];
  const modeStyle: Record<string, string> = {
    auto: "bg-emerald-50 text-emerald-700",
    approve: "bg-amber-50 text-amber-800",
    block: "bg-red-50 text-red-700",
  };
  return (
    <div className="flex h-full flex-1 flex-col bg-panel">
      <header className="border-line border-b px-5 py-3">
        <div className="font-semibold text-[15px]">Connected tools</div>
        <div className="text-[12px] text-muted">
          Every tool runs through the gateway. Tools from servers added by URL start as approve until an admin
          reviews them.
        </div>
      </header>
      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {servers.map((s) => (
          <section key={s}>
            <div className="mb-1.5 font-semibold text-[12px] text-muted uppercase tracking-wider">{s}</div>
            <div className="overflow-hidden rounded-xl border border-line">
              {tools
                .filter((t) => t.server === s)
                .map((t) => (
                  <div
                    key={t.name}
                    className="flex items-center gap-3 border-line border-b px-3.5 py-2 last:border-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-[12.5px]">{t.name}</div>
                      <div className="truncate text-[12px] text-muted">{t.description}</div>
                    </div>
                    {t.policy?.conditions.length ? (
                      <span className="text-[11px] text-muted">
                        {t.policy.conditions.length} condition{t.policy.conditions.length > 1 ? "s" : ""}
                      </span>
                    ) : null}
                    {t.policy?.protection && (
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-600">
                        {t.policy.protection}
                      </span>
                    )}
                    <span className="w-16 text-right text-[11px] text-muted">
                      {t.policy?.risk ?? "unreviewed"}
                    </span>
                    <span
                      className={cx(
                        "w-16 rounded-full px-2 py-0.5 text-center font-medium text-[11px]",
                        modeStyle[t.policy?.mode ?? "approve"],
                      )}
                    >
                      {t.policy?.mode ?? "approve"}
                    </span>
                  </div>
                ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
