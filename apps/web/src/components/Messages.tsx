import type { Message, MessagePart, ToolResult } from "@opsdeck/shared";
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  CornerUpLeft,
  Mail,
  MessageSquareText,
  Phone,
  Reply,
  Send,
} from "lucide-react";
import { useState } from "react";
import { cx, time } from "../lib/format";
import { useStore } from "../lib/store";
import { AgentAvatar, UserAvatar } from "./Avatar";
import { ApprovalCard, ReceiptCard, TaskCard } from "./Cards";

type Item =
  | { kind: "message"; m: Message }
  | { kind: "steps"; ms: Message[] }
  | { kind: "day"; label: string; key: string };

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
};

/** Fold runs of internal steps (tool calls and results) into one row, open on click. Mark day changes. */
function groupItems(ms: Message[]): Item[] {
  const out: Item[] = [];
  let day = "";
  for (const m of ms) {
    const d = new Date(m.createdAt).toDateString();
    if (d !== day) {
      day = d;
      out.push({ kind: "day", label: dayLabel(m.createdAt), key: `day-${d}` });
    }
    if (m.folded) {
      const prev = out.at(-1);
      if (prev?.kind === "steps") prev.ms.push(m);
      else out.push({ kind: "steps", ms: [m] });
    } else out.push({ kind: "message", m });
  }
  return out;
}

function Steps({ ms }: { ms: Message[] }) {
  const [open, setOpen] = useState(false);
  const agents = useStore((s) => s.agents);
  const calls = ms.flatMap((m) => m.parts.flatMap((p) => (p.type === "tool_calls" ? p.calls : [])));
  const results = new Map(
    ms.flatMap((m) =>
      m.parts.flatMap((p) => (p.type === "tool_result" ? [[p.result.toolCallId, p.result] as const] : [])),
    ),
  );
  const notes = ms.flatMap((m) =>
    m.parts.flatMap((p) => (p.type === "text" && m.author.kind === "system" ? [p.text] : [])),
  );
  const who = [
    ...new Set(ms.filter((m) => m.author.kind === "agent").map((m) => (m.author as { id: string }).id)),
  ];
  if (!calls.length && !notes.length) return null;
  const failed = [...results.values()].filter((r) => r.status !== "success").length;
  const names = [...new Set(calls.map((c) => c.name.replace(/_/g, " ")))];
  return (
    <div className="my-1.5 pl-12">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="group inline-flex max-w-full items-center gap-2 rounded-lg py-1 pr-2.5 pl-1.5 text-[12px] text-muted hover:bg-sunken hover:text-ink"
      >
        <ChevronRight
          size={13}
          className={cx("shrink-0 text-faint transition-transform duration-200", open && "rotate-90")}
        />
        <span className="flex shrink-0 -space-x-1">
          {who.map((id) => (
            <span key={id} className="rounded-[6px] ring-2 ring-white">
              <AgentAvatar id={id} size={16} showStatus={false} />
            </span>
          ))}
        </span>
        <span className="shrink-0 font-medium text-ink-soft">
          {who.length ? who.map((id) => agents[id]?.name).join(", ") : "OpsDeck"}
        </span>
        <span className="truncate">
          {calls.length ? (
            <>
              <span className="tnum">
                {calls.length} step{calls.length > 1 ? "s" : ""}
              </span>
              <span className="text-faint"> · {names.join(", ")}</span>
            </>
          ) : (
            "note"
          )}
        </span>
        {failed > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-50 px-1 text-amber-800">
            <CircleAlert size={11} /> {failed} not run
          </span>
        )}
      </button>
      {open && (
        <div className="fade-in mt-1 mb-2 ml-[13px] space-y-0 border-line border-l pl-4">
          {notes.map((n) => (
            <div key={n} className="relative py-1 text-[12px] text-muted leading-relaxed">
              <span className="absolute top-[9px] -left-[19.5px] h-1.5 w-1.5 rounded-full bg-stone-300 ring-2 ring-white" />
              <span className="whitespace-pre-wrap">{n}</span>
            </div>
          ))}
          {calls.map((c) => {
            const r = results.get(c.id) as ToolResult | undefined;
            const ok = r?.status === "success";
            return (
              <div key={c.id} className="relative py-1.5">
                <span
                  className={cx(
                    "absolute top-[11px] -left-[21px] grid h-2.5 w-2.5 place-items-center rounded-full ring-2 ring-white",
                    !r ? "bg-stone-300" : ok ? "bg-emerald-500" : "bg-amber-500",
                  )}
                />
                <div className="flex items-baseline gap-2">
                  <span className="font-medium font-mono text-[12px] text-ink">{c.name}</span>
                  {r && !ok && (
                    <span className="rounded bg-amber-50 px-1 font-medium text-[10.5px] text-amber-800">
                      {r.status}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-faint">
                  {c.arguments.length > 160 ? `${c.arguments.slice(0, 160)}…` : c.arguments}
                </div>
                {r && (
                  <div
                    className={cx(
                      "mt-1 whitespace-pre-wrap rounded-lg px-2.5 py-1.5 text-[12px] leading-relaxed",
                      ok ? "bg-sunken text-muted" : "bg-amber-50/70 text-amber-900",
                    )}
                  >
                    {r.content.length > 400 ? `${r.content.slice(0, 400)}…` : r.content}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Part({ p }: { p: MessagePart }) {
  const agents = useStore((s) => s.agents);
  switch (p.type) {
    case "text":
      return (
        <div className="max-w-[68ch] whitespace-pre-wrap leading-[1.6] [text-wrap:pretty]">{p.text}</div>
      );
    case "handoff":
      return (
        <div className="mt-0.5 flex max-w-xl items-start gap-2.5 rounded-xl bg-sunken px-3 py-2 ring-1 ring-line ring-inset">
          <div className="flex shrink-0 items-center gap-1 pt-px">
            <ArrowRight size={13} className="text-faint" />
            <AgentAvatar id={p.to} size={20} showStatus={false} />
          </div>
          <div className="min-w-0 text-[13px] leading-relaxed">
            <span className="font-semibold text-ink">{agents[p.to]?.name ?? p.to}</span>
            <span className="text-faint"> · handed off</span>
            <div className="text-ink-soft">{p.brief}</div>
          </div>
        </div>
      );
    case "task_card":
      return <TaskCard taskId={p.taskId} />;
    case "approval_card":
      return <ApprovalCard approvalId={p.approvalId} />;
    case "receipt":
      return <ReceiptCard receiptId={p.receiptId} />;
    case "screenshot":
      return (
        <a
          href={p.url}
          target="_blank"
          rel="noreferrer"
          className="group mt-1 block w-64 overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-line transition-shadow hover:shadow-raised"
        >
          <div className="overflow-hidden">
            <img
              src={p.url}
              alt={p.caption}
              className="block w-full transition-transform duration-500 group-hover:scale-[1.03]"
              loading="lazy"
            />
          </div>
          <div className="border-line border-t px-2.5 py-1.5 text-[11.5px] text-muted">{p.caption}</div>
        </a>
      );
    case "delivery": {
      const email = p.channel === "email";
      // Phone's words on a live call: spoken, not sent, so no delivery receipt.
      if (p.channel === "call")
        return (
          <div className="mt-0.5 flex max-w-xl items-start gap-2">
            <span className="mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-md bg-orange-50 text-orange-600 ring-1 ring-orange-200/70">
              <Phone size={11} />
            </span>
            <div className="rounded-2xl rounded-tl-md bg-orange-50/60 px-3 py-1.5 text-[13px] ring-1 ring-orange-200/50 ring-inset">
              <span className="mr-1.5 text-[11px] text-orange-700/80">Said on the call</span>
              {p.body}
            </div>
          </div>
        );
      return (
        <div className="mt-1 max-w-xl overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-line">
          <div className="flex items-center gap-2 border-line border-b bg-sunken px-3.5 py-2 text-[12px]">
            <span className="grid h-5 w-5 place-items-center rounded-md bg-white text-muted ring-1 ring-line">
              {email ? <Mail size={11} /> : <MessageSquareText size={11} />}
            </span>
            <span className="text-muted">{email ? "Email sent to" : "Text sent to"}</span>
            <span className="truncate font-medium text-ink">{p.to}</span>
            <span className="ml-auto inline-flex shrink-0 items-center gap-1 font-medium text-[11px] text-emerald-700">
              <Check size={12} style={{ strokeWidth: 2.25 }} /> Delivered
            </span>
          </div>
          <div className="px-3.5 py-3">
            {p.subject && <div className="mb-1.5 font-semibold text-[13.5px]">{p.subject}</div>}
            {email ? (
              <div className="whitespace-pre-wrap text-[13px] text-ink-soft leading-relaxed">{p.body}</div>
            ) : (
              <div className="inline-block max-w-sm rounded-2xl rounded-bl-md bg-stone-100 px-3 py-1.5 text-[13px]">
                {p.body}
              </div>
            )}
          </div>
        </div>
      );
    }
    case "question":
      return (
        <div className="mt-0.5 flex max-w-xl items-start gap-2 rounded-xl bg-amber-50/70 px-3 py-2 text-amber-950 ring-1 ring-amber-200/70 ring-inset">
          <CircleHelp size={15} className="mt-0.5 shrink-0 text-amber-600" />
          <span className="font-medium">{p.text}</span>
        </div>
      );
    default:
      return null;
  }
}

const CHANNEL_ICON = { email: Mail, text: MessageSquareText, call: Phone } as const;
const CHANNEL_NAME = { email: "Email", text: "Text", call: "Call" } as const;

function Bubble({ m, compact, onReply }: { m: Message; compact: boolean; onReply: (m: Message) => void }) {
  const agents = useStore((s) => s.agents);
  const users = useStore((s) => s.users);
  const replyTo = useStore((s) =>
    m.replyTo ? s.messages[m.chatId]?.find((x) => x.id === m.replyTo) : undefined,
  );
  const fromCustomer = m.direction === "from_customer";
  const isUser = m.author.kind === "user";
  const isSystem = m.author.kind === "system";
  const name =
    m.author.kind === "agent"
      ? (agents[m.author.id]?.name ?? m.author.id)
      : m.author.kind === "user"
        ? (users.find((u) => u.id === (m.author as { id: string }).id)?.name ?? "Staff")
        : m.author.kind === "customer"
          ? m.author.name
          : "OpsDeck";
  const Icon = CHANNEL_ICON[m.channel as keyof typeof CHANNEL_ICON] ?? Send;
  const channelName = CHANNEL_NAME[m.channel as keyof typeof CHANNEL_NAME];
  const tag =
    m.author.kind === "agent"
      ? "Agent"
      : isUser
        ? users.find((u) => u.id === (m.author as { id: string }).id)?.role
        : fromCustomer
          ? "Customer"
          : null;
  const replyText = replyTo?.parts.find((p) => p.type === "text");

  return (
    <div
      className={cx(
        "group fade-in relative -mx-3 flex gap-3 rounded-xl px-3 py-0.5 hover:bg-stone-50/70",
        compact ? "mt-0" : "mt-4",
      )}
    >
      <div className="w-9 shrink-0 pt-0.5">
        {!compact &&
          (m.author.kind === "agent" ? (
            <AgentAvatar id={m.author.id} size={36} showStatus={false} />
          ) : fromCustomer ? (
            <div className="grid h-9 w-9 place-items-center rounded-[11px] bg-sky-100 text-sky-700 ring-1 ring-sky-200/80 ring-inset">
              <Icon size={16} />
            </div>
          ) : isSystem ? (
            <div className="grid h-9 w-9 place-items-center rounded-[11px] bg-stone-100 text-muted ring-1 ring-line ring-inset">
              <Send size={14} />
            </div>
          ) : (
            <UserAvatar name={name} size={36} />
          ))}
        {compact && (
          <span className="tnum invisible block pt-1 text-right text-[10px] text-faint group-hover:visible">
            {time(m.createdAt).replace(/\s?[AP]M$/i, "")}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1 py-0.5">
        {!compact && (
          <div className="mb-0.5 flex items-baseline gap-2">
            <span className="font-semibold text-[13.5px] tracking-[-0.005em]">{name}</span>
            {tag && <span className="text-[11px] text-faint capitalize">{tag}</span>}
            <span className="tnum text-[11px] text-faint">{time(m.createdAt)}</span>
          </div>
        )}
        {replyTo && (
          <div className="mb-1 flex items-center gap-1.5 text-[11.5px] text-muted">
            <CornerUpLeft size={11} className="text-faint" />
            <span className="truncate border-line-strong border-l-2 pl-1.5">
              {replyText?.type === "text" ? replyText.text.slice(0, 80) : "a message"}
            </span>
          </div>
        )}
        {fromCustomer ? (
          <div className="mt-0.5 max-w-xl overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-sky-200/80">
            <div className="flex items-center gap-1.5 border-sky-100 border-b bg-sky-50/70 px-3.5 py-1.5 font-medium text-[11.5px] text-sky-800">
              <Icon size={12} /> {channelName ?? "Message"} from {name}
            </div>
            <div className="space-y-1 px-3.5 py-2.5 text-[14px]">
              {m.parts.map((p, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a stored message's parts never change order
                <Part key={`${m.id}-${i}`} p={p} />
              ))}
            </div>
          </div>
        ) : (
          <div
            className={cx(
              "space-y-1.5 text-[14px] text-ink",
              isUser &&
                m.parts.every((p) => p.type === "text") &&
                "inline-block max-w-xl rounded-2xl rounded-tl-md bg-sunken px-3.5 py-2 ring-1 ring-line ring-inset",
            )}
          >
            {m.parts.map((p, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a stored message's parts never change order
              <Part key={`${m.id}-${i}`} p={p} />
            ))}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => onReply(m)}
        title="Reply"
        aria-label="Reply"
        className="absolute top-1 right-2 grid h-7 w-7 place-items-center rounded-lg bg-white text-faint opacity-0 shadow-card ring-1 ring-line group-hover:opacity-100 hover:text-ink focus-visible:opacity-100"
      >
        <Reply size={14} />
      </button>
    </div>
  );
}

export function MessageList({ chatId, onReply }: { chatId: string; onReply: (m: Message) => void }) {
  const ms = useStore((s) => s.messages[chatId]);
  const typing = useStore((s) => s.typing[chatId]);
  const agents = useStore((s) => s.agents);
  if (!ms) return null;
  const items = groupItems(ms);
  let prevAuthor = "";
  let prevTime = 0;
  return (
    <div className="mx-auto max-w-[820px] px-6 pt-2 pb-8">
      {items.map((it) => {
        if (it.kind === "day") {
          prevAuthor = "";
          return (
            <div key={it.key} className="my-3 flex items-center gap-3 py-1">
              <div className="h-px flex-1 bg-line" />
              <span className="rounded-full bg-white px-2.5 py-0.5 font-medium text-[11px] text-muted shadow-card ring-1 ring-line">
                {it.label}
              </span>
              <div className="h-px flex-1 bg-line" />
            </div>
          );
        }
        if (it.kind === "steps") {
          prevAuthor = "";
          return <Steps key={it.ms[0]!.id} ms={it.ms} />;
        }
        const author = JSON.stringify(it.m.author);
        const t = Date.parse(it.m.createdAt);
        const compact = author === prevAuthor && t - prevTime < 120_000;
        prevAuthor = author;
        prevTime = t;
        return <Bubble key={it.m.id} m={it.m} compact={compact} onReply={onReply} />;
      })}
      {typing && (
        <div className="fade-in mt-4 flex gap-3">
          <AgentAvatar id={typing.agentId} size={36} showStatus={false} />
          <div className="min-w-0 py-0.5">
            <div className="mb-0.5 flex items-baseline gap-2">
              <span className="font-semibold text-[13.5px]">{agents[typing.agentId]?.name}</span>
              <span className="text-[11px] text-faint">writing…</span>
            </div>
            {typing.text ? (
              <div className="max-w-[68ch] whitespace-pre-wrap text-[14px] text-ink-soft leading-[1.6]">
                {typing.text}
                <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-pulse bg-ink" />
              </div>
            ) : (
              <div className="flex gap-1 pt-2">
                {[0, 150, 300].map((d) => (
                  <span
                    key={d}
                    className="h-1.5 w-1.5 animate-bounce rounded-full bg-stone-400"
                    style={{ animationDelay: `${d}ms` }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
