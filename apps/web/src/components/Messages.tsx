import type { Message, MessagePart, ToolResult } from "@opsdeck/shared";
import {
  ArrowRightLeft,
  ChevronRight,
  CornerUpLeft,
  Mail,
  MessageSquareText,
  Phone,
  Reply,
} from "lucide-react";
import { useState } from "react";
import { cx, time } from "../lib/format";
import { useStore } from "../lib/store";
import { AgentAvatar, UserAvatar } from "./Avatar";
import { ApprovalCard, ReceiptCard, TaskCard } from "./Cards";

type Item = { kind: "message"; m: Message } | { kind: "steps"; ms: Message[] };

/** Fold runs of internal steps (tool calls and results) into one row, open on click. */
function groupItems(ms: Message[]): Item[] {
  const out: Item[] = [];
  for (const m of ms) {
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
  return (
    <div className="my-0.5 pl-11">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-[12px] text-faint hover:text-muted"
      >
        <ChevronRight size={13} className={cx("transition-transform", open && "rotate-90")} />
        {who.map((id) => agents[id]?.name).join(", ")} ·{" "}
        {calls.length
          ? `${calls.length} step${calls.length > 1 ? "s" : ""}: ${[...new Set(calls.map((c) => c.name.replace(/_/g, " ")))].join(", ")}`
          : "update"}
        {failed > 0 && <span className="text-amber-700"> · {failed} not run</span>}
      </button>
      {open && (
        <div className="fade-in mt-1 space-y-1 border-line border-l-2 pl-3">
          {notes.map((n) => (
            <div key={n} className="whitespace-pre-wrap text-[12px] text-muted">
              {n}
            </div>
          ))}
          {calls.map((c) => {
            const r = results.get(c.id) as ToolResult | undefined;
            return (
              <div key={c.id} className="text-[12px]">
                <span className="font-mono text-ink">{c.name}</span>{" "}
                <span className="font-mono text-faint">
                  {c.arguments.length > 140 ? `${c.arguments.slice(0, 140)}…` : c.arguments}
                </span>
                {r && (
                  <div
                    className={cx(
                      "whitespace-pre-wrap",
                      r.status === "success" ? "text-muted" : "text-amber-800",
                    )}
                  >
                    {r.status !== "success" && <b>{r.status}: </b>}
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

function Part({ p, m }: { p: MessagePart; m: Message }) {
  const agents = useStore((s) => s.agents);
  switch (p.type) {
    case "text":
      return <div className="whitespace-pre-wrap leading-relaxed">{p.text}</div>;
    case "handoff":
      return (
        <div className="flex items-start gap-1.5">
          <ArrowRightLeft size={13} className="mt-1 shrink-0 text-faint" />
          <div>
            <span className="font-medium" style={{ color: agents[p.to]?.color }}>
              @{agents[p.to]?.name ?? p.to}
            </span>{" "}
            {p.brief}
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
          className="mt-1 block w-56 overflow-hidden rounded-lg border border-line bg-white hover:shadow-sm"
        >
          <img src={p.url} alt={p.caption} className="block w-full" loading="lazy" />
          <div className="border-line border-t px-2 py-1 text-[11.5px] text-muted">{p.caption}</div>
        </a>
      );
    case "delivery":
      return (
        <div className="mt-0.5 max-w-lg rounded-xl border border-sky-200 bg-sky-50/60 px-3 py-2">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-[11.5px] text-sky-800">
            {p.channel === "email" ? <Mail size={12} /> : <MessageSquareText size={12} />}
            Sent to {p.to}
          </div>
          {p.subject && <div className="font-medium text-[13px]">{p.subject}</div>}
          <div className="whitespace-pre-wrap text-[13px] leading-relaxed">{p.body}</div>
        </div>
      );
    case "question":
      return <div className="font-medium">{p.text}</div>;
    default:
      return m.folded ? null : null;
  }
}

const CHANNEL_ICON = { email: Mail, text: MessageSquareText, call: Phone } as const;

function Bubble({ m, compact, onReply }: { m: Message; compact: boolean; onReply: (m: Message) => void }) {
  const agents = useStore((s) => s.agents);
  const users = useStore((s) => s.users);
  const replyTo = useStore((s) =>
    m.replyTo ? s.messages[m.chatId]?.find((x) => x.id === m.replyTo) : undefined,
  );
  const fromCustomer = m.direction === "from_customer";
  const isUser = m.author.kind === "user";
  const name =
    m.author.kind === "agent"
      ? (agents[m.author.id]?.name ?? m.author.id)
      : m.author.kind === "user"
        ? (users.find((u) => u.id === (m.author as { id: string }).id)?.name ?? "Staff")
        : m.author.kind === "customer"
          ? m.author.name
          : "OpsDeck";
  const Icon = CHANNEL_ICON[m.channel as keyof typeof CHANNEL_ICON];
  const hasCard = m.parts.some((p) =>
    ["approval_card", "task_card", "receipt", "delivery", "screenshot"].includes(p.type),
  );

  return (
    <div className={cx("group fade-in flex gap-2.5", compact ? "mt-0.5" : "mt-3")}>
      <div className="w-[34px] shrink-0">
        {!compact &&
          (m.author.kind === "agent" ? (
            <AgentAvatar id={m.author.id} size={34} showStatus={false} />
          ) : m.author.kind === "customer" ? (
            <div className="grid h-[34px] w-[34px] place-items-center rounded-full bg-sky-100 text-sky-700">
              {Icon ? <Icon size={16} /> : "?"}
            </div>
          ) : (
            <UserAvatar name={name} size={34} />
          ))}
      </div>
      <div className="min-w-0 flex-1">
        {!compact && (
          <div className="mb-0.5 flex items-baseline gap-2">
            <span
              className="font-semibold text-[13.5px]"
              style={m.author.kind === "agent" ? { color: agents[m.author.id]?.color } : undefined}
            >
              {name}
            </span>
            {fromCustomer && (
              <span className="rounded bg-sky-100 px-1.5 py-px font-medium text-[10.5px] text-sky-800">
                {m.channel === "email" ? "Email" : m.channel === "text" ? "Text" : "Call"} from customer
              </span>
            )}
            <span className="text-[11px] text-faint">{time(m.createdAt)}</span>
          </div>
        )}
        {replyTo && (
          <div className="mb-1 flex items-center gap-1 text-[11.5px] text-muted">
            <CornerUpLeft size={11} /> replying to{" "}
            {replyTo.parts.find((p) => p.type === "text")?.type === "text"
              ? (replyTo.parts.find((p) => p.type === "text") as { text: string }).text.slice(0, 60)
              : "a message"}
          </div>
        )}
        <div
          className={cx(
            "space-y-1 text-[14px]",
            fromCustomer &&
              "inline-block max-w-xl rounded-xl rounded-tl-sm bg-sky-50 px-3 py-2 ring-1 ring-sky-100",
            isUser &&
              !hasCard &&
              "inline-block max-w-xl rounded-xl rounded-tl-sm bg-white px-3 py-2 ring-1 ring-line",
          )}
        >
          {m.parts.map((p, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a stored message's parts never change order
            <Part key={`${m.id}-${i}`} p={p} m={m} />
          ))}
        </div>
      </div>
      <button
        type="button"
        onClick={() => onReply(m)}
        title="Reply"
        className="invisible self-start rounded p-1 text-faint hover:bg-stone-100 hover:text-ink group-hover:visible"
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
  if (!ms) return <div className="p-8 text-center text-faint">Loading…</div>;
  const items = groupItems(ms);
  let prevAuthor = "";
  let prevTime = 0;
  return (
    <div className="px-5 pb-4">
      {items.map((it) => {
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
        <div className="fade-in mt-3 flex gap-2.5">
          <AgentAvatar id={typing.agentId} size={34} showStatus={false} />
          <div>
            <div className="font-semibold text-[13.5px]" style={{ color: agents[typing.agentId]?.color }}>
              {agents[typing.agentId]?.name}
            </div>
            <div className="whitespace-pre-wrap text-[14px] text-muted">{typing.text}▍</div>
          </div>
        </div>
      )}
    </div>
  );
}
