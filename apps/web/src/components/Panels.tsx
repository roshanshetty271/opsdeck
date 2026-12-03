import type { NeedsYouItem } from "@opsdeck/shared";
import {
  ArrowUp,
  Bell,
  Check,
  CircleHelp,
  ClipboardList,
  Link2,
  Mail,
  MessageSquareText,
  Phone,
  SearchCheck,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Wrench,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "../lib/api";
import { cx, since, time } from "../lib/format";
import { openChat, useStore } from "../lib/store";
import { AgentAvatar, UserAvatar } from "./Avatar";
import { PhoneCall } from "./Voice";

/** Scroll the chat to an approval card and flash it, once the chat has rendered. */
function revealApproval(approvalId: string, tries = 20) {
  const el = document.getElementById(`approval-${approvalId}`);
  if (!el) {
    if (tries > 0) setTimeout(() => revealApproval(approvalId, tries - 1), 50);
    return;
  }
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("flash");
  void el.offsetWidth; // restart the animation if it is already flashing
  el.classList.add("flash");
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

function Modal({
  title,
  subtitle,
  onClose,
  children,
  width = 480,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  useEscape(onClose);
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
        className="pop-in max-h-[85vh] w-full overflow-y-auto rounded-2xl bg-white shadow-pop ring-1 ring-black/[0.06]"
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start px-5 pt-4 pb-1">
          <div>
            <div className="font-semibold text-[16px] tracking-[-0.015em]">{title}</div>
            {subtitle && <div className="mt-0.5 text-[12.5px] text-muted">{subtitle}</div>}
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

/** A panel that slides in from the right, for lists you work through. */
function Sheet({
  title,
  icon,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  icon: ReactNode;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEscape(onClose);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click closes; Escape is handled above
    <div className="backdrop-in fixed inset-0 z-40 bg-stone-900/15" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="slide-in absolute top-2 right-2 bottom-2 flex w-[440px] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-pop ring-1 ring-black/[0.06]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-line border-b px-5 py-4">
          {icon}
          <div className="min-w-0 flex-1 leading-tight">
            <div className="font-semibold text-[16px] tracking-[-0.015em]">{title}</div>
            {subtitle && <div className="mt-0.5 text-[12.5px] text-muted">{subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-lg text-faint hover:bg-sunken hover:text-ink"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

const input =
  "w-full rounded-lg bg-white px-3 py-2 text-[14px] ring-1 ring-line outline-none transition-shadow placeholder:text-faint focus:ring-2 focus:ring-ink/80";

export function NewGroup({ onClose }: { onClose: () => void }) {
  const agents = useStore((s) => Object.values(s.agents));
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const ok = title.trim() && picked.length >= 2 && picked.length <= 6;
  return (
    <Modal title="New group chat" subtitle="Put two to six agents on one piece of work." onClose={onClose}>
      <label className="block font-medium text-[12.5px] text-ink-soft" htmlFor="group-title">
        Name
      </label>
      <input
        id="group-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Renewals for March"
        className={cx(input, "mt-1.5")}
      />
      <div className="mt-5 mb-1.5 flex items-baseline font-medium text-[12.5px] text-ink-soft">
        Agents
        <span
          className={cx(
            "tnum ml-auto font-normal text-[12px]",
            picked.length > 6 ? "text-red-700" : "text-faint",
          )}
        >
          {picked.length} of 2–6 picked
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {agents.map((a) => {
          const on = picked.includes(a.id);
          return (
            <button
              key={a.id}
              type="button"
              aria-pressed={on}
              onClick={() => setPicked(on ? picked.filter((x) => x !== a.id) : [...picked, a.id])}
              className={cx(
                "relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left ring-1",
                on ? "bg-sunken ring-ink shadow-card" : "ring-line hover:bg-sunken",
              )}
            >
              <AgentAvatar id={a.id} size={30} showStatus={false} />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-[13px]">{a.name}</div>
                <div className="truncate text-[11.5px] text-muted">{a.job}</div>
              </div>
              <span
                className={cx(
                  "grid h-4 w-4 shrink-0 place-items-center rounded-full ring-1",
                  on ? "bg-ink text-white ring-ink" : "ring-line-strong",
                )}
              >
                {on && <Check size={10} style={{ strokeWidth: 3 }} />}
              </span>
            </button>
          );
        })}
      </div>
      {error && <div className="mt-3 text-[12.5px] text-red-700">{error}</div>}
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
        className="mt-5 w-full rounded-xl bg-ink py-2.5 font-medium text-[13.5px] text-white shadow-card hover:bg-ink-soft disabled:bg-stone-200 disabled:text-stone-400 disabled:shadow-none"
      >
        Start group chat
      </button>
    </Modal>
  );
}

function ItemShell({
  icon,
  tone,
  children,
}: {
  icon: ReactNode;
  tone: "amber" | "sky" | "red" | "stone";
  children: ReactNode;
}) {
  const tones = {
    amber: "bg-amber-100 text-amber-700",
    sky: "bg-sky-100 text-sky-700",
    red: "bg-red-100 text-red-700",
    stone: "bg-stone-100 text-stone-600",
  };
  return (
    <div className="flex gap-3 rounded-xl bg-white p-3 shadow-card ring-1 ring-line">
      <span className={cx("grid h-8 w-8 shrink-0 place-items-center rounded-lg", tones[tone])}>{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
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
        onClick={async () => {
          onDone();
          await openChat(item.chatId);
          revealApproval(item.approvalId);
        }}
        className="group flex w-full gap-3 rounded-xl bg-white p-3 text-left shadow-card ring-1 ring-amber-300/60 hover:shadow-raised"
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-400 text-amber-950">
          <ShieldAlert size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-medium text-[13.5px] leading-snug">{item.summary}</div>
          <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-muted">
            <span className="font-mono">{item.approvalId}</span> · {since(item.createdAt)}
            <span className="ml-auto font-medium text-ink opacity-0 transition-opacity group-hover:opacity-100">
              Review →
            </span>
          </div>
        </div>
      </button>
    );
  if (item.kind === "which_case")
    return (
      <ItemShell icon={<CircleHelp size={16} />} tone="sky">
        <div className="font-medium text-[13.5px]">Which case is this for?</div>
        <div className="mt-1 rounded-lg bg-sunken px-2.5 py-1.5 text-[12.5px] text-ink-soft ring-1 ring-line ring-inset">
          <span className="font-medium">{item.from}</span>: "{item.preview}"
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {item.candidates.map((c) => (
            <button
              key={c.caseId}
              type="button"
              disabled={busy}
              onClick={() => answer({ caseId: c.caseId })}
              className={cx(
                "rounded-lg px-2.5 py-1 text-[12.5px] ring-1",
                c.caseId === item.suggested
                  ? "bg-ink text-white ring-ink hover:bg-ink-soft"
                  : "bg-white ring-line hover:bg-sunken",
              )}
            >
              <span className="font-mono text-[11.5px] opacity-70">{c.caseId}</span> {c.title}
              {c.caseId === item.suggested && <span className="opacity-70"> · Lead's pick</span>}
            </button>
          ))}
          <button
            type="button"
            disabled={busy}
            onClick={() => answer({ caseId: "new" })}
            className="rounded-lg px-2.5 py-1 text-[12.5px] text-muted ring-1 ring-line ring-dashed hover:text-ink"
          >
            New case
          </button>
        </div>
      </ItemShell>
    );
  if (item.kind === "did_it_go_through")
    return (
      <ItemShell icon={<SearchCheck size={16} />} tone="red">
        <div className="font-medium text-[13.5px]">Did this go through?</div>
        <div className="mt-0.5 text-[12.5px] text-muted leading-relaxed">
          {item.summary} (<span className="font-mono">{item.taskId}</span>). OpsDeck couldn't confirm it and
          won't retry on its own.
        </div>
        <div className="mt-2.5 flex gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => answer({ wentThrough: true })}
            className="rounded-lg bg-ink px-3 py-1.5 font-medium text-[12.5px] text-white shadow-card hover:bg-ink-soft"
          >
            Yes, it went through
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => answer({ wentThrough: false })}
            className="rounded-lg bg-white px-3 py-1.5 text-[12.5px] ring-1 ring-line hover:bg-sunken"
          >
            No, it didn't
          </button>
        </div>
      </ItemShell>
    );
  return (
    <ItemShell icon={<CircleHelp size={16} />} tone="stone">
      <div className="text-[13.5px]">{item.text}</div>
      <div className="mt-0.5 font-mono text-[11.5px] text-muted">{item.taskId}</div>
    </ItemShell>
  );
}

export function NeedsYouPanel({ onClose }: { onClose: () => void }) {
  const items = useStore((s) => s.needsYou);
  return (
    <Sheet
      title="Needs you"
      subtitle={items.length ? `${items.length} waiting on a person` : "Nothing is waiting on you"}
      icon={
        <span
          className={cx(
            "grid h-9 w-9 place-items-center rounded-xl",
            items.length ? "bg-amber-400 text-amber-950" : "bg-stone-100 text-muted",
          )}
        >
          <Bell size={17} />
        </span>
      }
      onClose={onClose}
    >
      {items.length === 0 ? (
        <div className="flex flex-col items-center px-6 pt-20 text-center">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/70">
            <Check size={22} />
          </div>
          <div className="mt-3 font-semibold text-[14.5px]">You're all caught up</div>
          <p className="mt-1 max-w-[260px] text-[12.5px] text-muted leading-relaxed">
            Approvals, "which case?" questions and unconfirmed writes show up here.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((i, n) => (
            <div key={i.id} className="fade-in" style={{ animationDelay: `${n * 40}ms` }}>
              <NeedsItem item={i} onDone={onClose} />
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}

/** A demo prop: the presenter plays the customers from here. */
export function CustomerPhone({ onClose }: { onClose: () => void }) {
  const [customers, setCustomers] = useState<{ id: string; name: string; phone: string; email: string }[]>(
    [],
  );
  const [who, setWho] = useState("CU-1002");
  const [mode, setMode] = useState<"text" | "call" | "email">("text");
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
    <div
      className="slide-in fixed right-6 bottom-6 z-30 h-[min(640px,calc(100dvh-48px))] w-[330px] rounded-[48px] bg-gradient-to-b from-stone-800 to-stone-950 p-[10px] shadow-pop ring-1 ring-black/40"
      role="dialog"
      aria-label="Customer's phone (demo)"
    >
      <div className="relative flex h-full flex-col overflow-hidden rounded-[38px] bg-white">
        <div className="flex items-center justify-between px-7 pt-3 pb-1 font-semibold text-[12px]">
          <span className="tnum">9:41</span>
          <span className="absolute top-2.5 left-1/2 h-[22px] w-[86px] -translate-x-1/2 rounded-full bg-black" />
          <span className="flex items-center gap-1">
            <span className="flex items-end gap-px">
              {[4, 6, 8, 10].map((h) => (
                <span key={h} className="w-[3px] rounded-sm bg-ink" style={{ height: h }} />
              ))}
            </span>
            <span className="ml-1 h-[10px] w-[20px] rounded-[3px] ring-1 ring-ink/60">
              <span className="m-px block h-[6px] w-[14px] rounded-[1px] bg-ink" />
            </span>
          </span>
        </div>
        <div className="flex flex-col items-center gap-1 border-line border-b px-4 pt-2 pb-2.5">
          {c && <UserAvatar name={c.name} size={40} />}
          <div className="relative flex items-center gap-1">
            <select
              aria-label="Customer"
              value={who}
              onChange={(e) => setWho(e.target.value)}
              className="cursor-pointer appearance-none bg-transparent pr-3 text-center font-medium text-[13px] outline-none"
            >
              {customers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            <span className="pointer-events-none absolute right-0 text-[9px] text-faint">▼</span>
          </div>
          <div className="mt-1 flex w-full rounded-lg bg-stone-100 p-0.5 text-[11.5px]">
            {(["text", "call", "email"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cx(
                  "flex flex-1 items-center justify-center gap-1 rounded-md py-1",
                  mode === m ? "bg-white font-medium shadow-card" : "text-muted",
                )}
              >
                {m === "text" ? (
                  <MessageSquareText size={12} />
                ) : m === "call" ? (
                  <Phone size={12} />
                ) : (
                  <Mail size={12} />
                )}
                {m === "text" ? "Messages" : m === "call" ? "Call" : "Email"}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="absolute top-10 right-4 grid h-6 w-6 place-items-center rounded-full bg-stone-100 text-muted hover:text-ink"
            aria-label="Close phone"
          >
            <X size={13} />
          </button>
        </div>
        {mode === "call" && c && (
          <div className="min-h-0 flex-1">
            <PhoneCall customer={c} />
          </div>
        )}
        <div className={cx("flex-1 space-y-1.5 overflow-y-auto px-3 py-3", mode === "call" && "hidden")}>
          {mode === "text" ? (
            texts.length ? (
              texts.map((t) => (
                <div
                  key={t.id}
                  className={cx("flex", t.direction === "in" ? "justify-end" : "justify-start")}
                >
                  <div
                    className={cx(
                      "max-w-[78%] rounded-[18px] px-3 py-1.5 text-[13px] leading-snug",
                      t.direction === "in"
                        ? "rounded-br-md bg-[#0a84ff] text-white"
                        : "rounded-bl-md bg-[#e9e9eb]",
                    )}
                  >
                    {t.body}
                    <div
                      className={cx(
                        "tnum mt-0.5 text-right text-[9.5px]",
                        t.direction === "in" ? "text-white/70" : "text-faint",
                      )}
                    >
                      {time(t.at)}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="pt-20 text-center text-[12px] text-faint">No texts with the agency yet.</div>
            )
          ) : (
            <div className="space-y-2">
              <div className="text-[11.5px] text-muted">From {c?.email}</div>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                className="w-full rounded-lg bg-stone-100 px-2.5 py-1.5 text-[13px] outline-none focus:ring-2 focus:ring-[#0a84ff]/50"
              />
            </div>
          )}
        </div>
        <div className={cx("flex items-end gap-1.5 px-2.5 pt-1.5 pb-6", mode === "call" && "hidden")}>
          <textarea
            rows={mode === "email" ? 4 : 1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (mode === "text" && e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={mode === "text" ? "iMessage" : "Write an email"}
            aria-label={mode === "text" ? "Text message" : "Email body"}
            className="min-w-0 flex-1 resize-none rounded-[18px] px-3 py-1.5 text-[13px] outline-none ring-1 ring-stone-300 focus:ring-stone-400"
          />
          <button
            type="button"
            onClick={() => void send()}
            disabled={!draft.trim()}
            className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-[#0a84ff] text-white disabled:bg-stone-200 disabled:text-stone-400"
            aria-label="Send"
          >
            <ArrowUp size={16} style={{ strokeWidth: 2.5 }} />
          </button>
        </div>
        <span className="absolute bottom-1.5 left-1/2 h-1 w-28 -translate-x-1/2 rounded-full bg-ink/80" />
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

function PageHeader({
  icon,
  title,
  subtitle,
  right,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  right?: ReactNode;
}) {
  return (
    <header className="flex items-center gap-3 border-line border-b px-6 py-4">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-sunken text-muted ring-1 ring-line ring-inset">
        {icon}
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <h1 className="font-semibold text-[16px] tracking-[-0.015em]">{title}</h1>
        <div className="mt-0.5 truncate text-[12.5px] text-muted">{subtitle}</div>
      </div>
      {right}
    </header>
  );
}

const ACTION_TONE = (a: string) =>
  /reject|fail|block|cancel|broken/.test(a)
    ? "bg-red-50 text-red-700 ring-red-200/70"
    : /approv|succeed|executed|done|close/.test(a)
      ? "bg-emerald-50 text-emerald-800 ring-emerald-200/70"
      : /propos|edit|wait|pending/.test(a)
        ? "bg-amber-50 text-amber-800 ring-amber-200/70"
        : "bg-stone-100 text-stone-700 ring-stone-200";

export function AuditView() {
  const [data, setData] = useState<{ entries: AuditEntry[]; brokenAt: number | null } | null>(null);
  const tick = useStore((s) => Math.floor(s.lastSeq / 10));
  const agents = useStore((s) => s.agents);
  const users = useStore((s) => s.users);
  useEffect(() => {
    if (tick >= 0) void api<typeof data>("/audit").then(setData);
  }, [tick]);
  const actor = (a: AuditEntry["actor"]) =>
    a.kind === "agent" ? (
      <span className="inline-flex items-center gap-1.5">
        <AgentAvatar id={a.id ?? ""} size={18} showStatus={false} />
        {agents[a.id ?? ""]?.name ?? a.id}
      </span>
    ) : a.kind === "user" ? (
      <span className="inline-flex items-center gap-1.5">
        <UserAvatar name={users.find((u) => u.id === a.id)?.name ?? "?"} size={18} />
        {users.find((u) => u.id === a.id)?.name ?? a.id}
      </span>
    ) : (
      <span className="text-muted">OpsDeck</span>
    );
  const intact = data?.brokenAt === null;
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-panel shadow-panel">
      <PageHeader
        icon={<ClipboardList size={17} />}
        title="Audit log"
        subtitle="Append-only and hash-chained. Every proposal, decision, dispatch and result."
        right={
          data && (
            <span
              className={cx(
                "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium text-[12px] ring-1 ring-inset",
                intact
                  ? "bg-emerald-50 text-emerald-800 ring-emerald-200/70"
                  : "bg-red-50 text-red-700 ring-red-200/70",
              )}
            >
              {intact ? <ShieldCheck size={14} /> : <ShieldX size={14} />}
              {intact ? `Chain intact · ${data.entries.length} entries` : `Chain broken at #${data.brokenAt}`}
            </span>
          )
        }
      />
      <div className="flex-1 overflow-auto">
        <table className="w-full text-[12.5px]">
          <thead className="sticky top-0 z-10 bg-white/90 text-left text-[11.5px] text-muted backdrop-blur">
            <tr className="shadow-[inset_0_-1px_0_var(--color-line)]">
              <th className="py-2.5 pr-2 pl-6 font-medium">Time</th>
              <th className="px-2 py-2.5 font-medium">Who</th>
              <th className="px-2 py-2.5 font-medium">What</th>
              <th className="px-2 py-2.5 font-medium">Tool</th>
              <th className="px-2 py-2.5 font-medium">Task</th>
              <th className="px-2 py-2.5 font-medium">Detail</th>
              <th className="py-2.5 pr-6 pl-2 text-right font-medium">Hash</th>
            </tr>
          </thead>
          <tbody>
            {!data &&
              [0, 1, 2, 3, 4, 5].map((i) => (
                <tr key={i}>
                  <td colSpan={7} className="px-6 py-2">
                    <div className="shimmer h-4 rounded" />
                  </td>
                </tr>
              ))}
            {data?.entries.map((e) => (
              <tr key={e.id} className="border-line border-b align-middle hover:bg-sunken/70">
                <td className="tnum whitespace-nowrap py-2 pr-2 pl-6 text-muted">{time(e.at)}</td>
                <td className="whitespace-nowrap px-2 py-2">{actor(e.actor)}</td>
                <td className="whitespace-nowrap px-2 py-2">
                  <span
                    className={cx(
                      "rounded-md px-1.5 py-0.5 font-medium text-[11.5px] ring-1 ring-inset",
                      ACTION_TONE(e.action),
                    )}
                  >
                    {e.action}
                  </span>
                </td>
                <td className="px-2 py-2 font-mono text-[11.5px] text-ink-soft">{e.tool ?? ""}</td>
                <td className="px-2 py-2 font-mono text-[11.5px] text-ink-soft">{e.taskId ?? ""}</td>
                <td
                  className="max-w-md truncate px-2 py-2 font-mono text-[11px] text-faint"
                  title={JSON.stringify(e.detail)}
                >
                  {JSON.stringify(e.detail)}
                </td>
                <td className="py-2 pr-6 pl-2 text-right">
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-faint">
                    <Link2 size={10} />
                    {e.hash.slice(0, 10)}
                  </span>
                </td>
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

const SERVER_NAMES: Record<string, string> = { crm: "CRM", sms: "SMS", mcp: "MCP" };

const MODE_STYLE: Record<string, { cls: string; label: string }> = {
  auto: { cls: "bg-emerald-50 text-emerald-800 ring-emerald-200/70", label: "Runs on its own" },
  approve: { cls: "bg-amber-50 text-amber-800 ring-amber-200/70", label: "Asks first" },
  block: { cls: "bg-red-50 text-red-700 ring-red-200/70", label: "Blocked" },
};

export function ToolsView() {
  const [tools, setTools] = useState<ToolRow[] | null>(null);
  useEffect(() => {
    void api<ToolRow[]>("/tools").then(setTools);
  }, []);
  const list = tools ?? [];
  const servers = [...new Set(list.map((t) => t.server))];
  const count = (m: string) => list.filter((t) => (t.policy?.mode ?? "approve") === m).length;
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-panel shadow-panel">
      <PageHeader
        icon={<Wrench size={17} />}
        title="Connected tools"
        subtitle="Every tool runs through the gateway. Tools from servers added by URL ask first until an admin reviews them."
        right={
          tools && (
            <div className="flex shrink-0 gap-1.5 text-[11.5px]">
              {(["auto", "approve", "block"] as const).map((m) => (
                <span
                  key={m}
                  className={cx(
                    "tnum rounded-md px-2 py-1 font-medium ring-1 ring-inset",
                    MODE_STYLE[m]!.cls,
                  )}
                >
                  {count(m)} {MODE_STYLE[m]!.label.toLowerCase()}
                </span>
              ))}
            </div>
          )
        }
      />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[960px] space-y-6 px-6 py-6">
          {!tools &&
            [0, 1].map((i) => (
              <div key={i} className="space-y-2">
                <div className="shimmer h-4 w-24 rounded" />
                <div className="shimmer h-28 rounded-xl" />
              </div>
            ))}
          {servers.map((s) => {
            const rows = list.filter((t) => t.server === s);
            return (
              <section key={s}>
                <div className="mb-2 flex items-baseline gap-2 px-1">
                  <h2 className="font-semibold text-[13.5px]">
                    {SERVER_NAMES[s] ?? s.charAt(0).toUpperCase() + s.slice(1)}
                  </h2>
                  <span className="tnum text-[12px] text-faint">
                    {rows.length} tool{rows.length > 1 ? "s" : ""}
                  </span>
                </div>
                <div className="divide-y divide-line overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-line">
                  {rows.map((t) => {
                    const mode = MODE_STYLE[t.policy?.mode ?? "approve"] ?? MODE_STYLE.approve!;
                    return (
                      <div key={t.name} className="flex items-center gap-3 px-4 py-2.5 hover:bg-sunken/60">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium font-mono text-[12.5px]">{t.name}</div>
                          <div className="truncate text-[12px] text-muted">{t.description}</div>
                        </div>
                        {t.policy?.conditions.length ? (
                          <span className="tnum shrink-0 text-[11px] text-muted">
                            {t.policy.conditions.length} condition{t.policy.conditions.length > 1 ? "s" : ""}
                          </span>
                        ) : null}
                        {t.policy?.protection && (
                          <span className="shrink-0 rounded-md bg-sunken px-1.5 py-0.5 text-[11px] text-ink-soft ring-1 ring-line ring-inset">
                            {t.policy.protection}
                          </span>
                        )}
                        <span className="w-20 shrink-0 text-right text-[11.5px] text-muted capitalize">
                          {t.policy?.risk ?? "unreviewed"}
                        </span>
                        <span
                          className={cx(
                            "w-[120px] shrink-0 rounded-md px-2 py-0.5 text-center font-medium text-[11px] ring-1 ring-inset",
                            mode.cls,
                          )}
                        >
                          {mode.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
