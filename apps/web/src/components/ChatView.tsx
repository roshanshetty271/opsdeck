import type { Message } from "@opsdeck/shared";
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  CalendarClock,
  CornerUpLeft,
  Lock,
  Mail,
  Monitor,
  Phone,
  Play,
  Sparkles,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { cx, duration, since, time } from "../lib/format";
import { useStore } from "../lib/store";
import { openProfile } from "./Agents";
import { AgentAvatar, StatusPill, UserAvatar } from "./Avatar";
import { TaskStateChip } from "./Cards";
import { MessageList } from "./Messages";
import { MicButton, useSpokenReplies } from "./Voice";

function Composer({
  chatId,
  replyTo,
  clearReply,
}: {
  chatId: string;
  replyTo: Message | null;
  clearReply: () => void;
}) {
  const chat = useStore((s) => s.chats[chatId]);
  const agents = useStore((s) => s.agents);
  const examples = useStore((s) => s.vertical.examplePrompts);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const memberAgents =
    chat?.members
      .filter((m) => m.kind === "agent")
      .map((m) => agents[m.id])
      .filter((a) => !!a) ?? [];
  const query = text.match(/@(\w*)$/)?.[1];
  const [dismissed, setDismissed] = useState<string | null>(null); // Escape hides the picker for this "@query"
  const [active, setActive] = useState(0);
  const suggestions =
    query !== undefined && chat?.kind === "group" && dismissed !== text
      ? memberAgents.filter((a) => a.name.toLowerCase().startsWith(query.toLowerCase()))
      : [];
  const pick = (name: string) => {
    setText(text.replace(/@\w*$/, `@${name} `));
    setActive(0);
    ref.current?.focus();
  };
  const direct = chat?.kind === "direct";

  useEffect(() => {
    if (replyTo) ref.current?.focus();
  }, [replyTo]);

  // Grow with the text, up to a cap.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the text changes
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    const mentions = memberAgents.filter((a) => new RegExp(`@${a.name}\\b`, "i").test(body)).map((a) => a.id);
    setSending(true);
    setError("");
    try {
      await api(`/chats/${chatId}/messages`, { body: { text: body, replyTo: replyTo?.id, mentions } });
      setText("");
      clearReply();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const replyText = replyTo?.parts.find((p) => p.type === "text");
  const showExamples = direct && memberAgents[0]?.role === "lead" && !text;

  return (
    <div className="relative px-6 pb-4">
      <div className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-white to-transparent" />
      <div className="mx-auto max-w-[820px]">
        {showExamples && examples.length > 1 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {examples.slice(1).map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => {
                  setText(ex);
                  ref.current?.focus();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sunken px-2.5 py-1 text-[12px] text-muted ring-1 ring-line ring-inset hover:bg-white hover:text-ink hover:shadow-card"
              >
                <Sparkles size={12} className="text-faint" />
                {ex}
              </button>
            ))}
          </div>
        )}
        {suggestions.length > 0 && (
          <div
            role="listbox"
            aria-label="Agents to mention"
            className="pop-in mb-2 inline-flex gap-1 rounded-xl bg-panel p-1 shadow-raised ring-1 ring-line"
          >
            {suggestions.map((a, i) => (
              <button
                key={a.id}
                type="button"
                role="option"
                aria-selected={i === Math.min(active, suggestions.length - 1)}
                onClick={() => pick(a.name)}
                className={cx(
                  "flex items-center gap-2 rounded-lg px-2 py-1 text-[13px] hover:bg-sunken",
                  i === Math.min(active, suggestions.length - 1) && "bg-sunken ring-1 ring-line ring-inset",
                )}
              >
                <AgentAvatar id={a.id} size={20} showStatus={false} />
                <span className="font-medium">{a.name}</span>
                <span className="text-[11.5px] text-faint">{a.job.split(" ").slice(0, 3).join(" ")}…</span>
              </button>
            ))}
          </div>
        )}
        <div
          className={cx(
            "rounded-2xl bg-panel shadow-raised ring-1 ring-line transition-shadow focus-within:shadow-pop focus-within:ring-line-strong",
            sending && "opacity-80",
          )}
        >
          {replyTo && (
            <div className="flex items-center gap-2 border-line border-b px-3.5 py-2 text-[12px] text-muted">
              <CornerUpLeft size={13} className="text-faint" />
              <span className="shrink-0">
                Replying to{" "}
                <b className="font-medium text-ink">
                  {replyTo.author.kind === "agent" ? agents[replyTo.author.id]?.name : "message"}
                </b>
              </span>
              {replyText?.type === "text" && <span className="truncate text-faint">{replyText.text}</span>}
              <button
                type="button"
                onClick={clearReply}
                className="ml-auto grid h-5 w-5 shrink-0 place-items-center rounded text-faint hover:bg-sunken hover:text-ink"
                aria-label="Cancel reply"
              >
                <X size={13} />
              </button>
            </div>
          )}
          <div className="flex items-end gap-2 py-2 pr-2 pl-4">
            <textarea
              ref={ref}
              rows={1}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                // While the mention picker is open, the keys drive it: Enter or Tab picks, arrows move.
                if (suggestions.length) {
                  const n = suggestions.length;
                  if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    pick(suggestions[Math.min(active, n - 1)]!.name);
                    return;
                  }
                  if (
                    e.key === "ArrowRight" ||
                    e.key === "ArrowDown" ||
                    e.key === "ArrowLeft" ||
                    e.key === "ArrowUp"
                  ) {
                    e.preventDefault();
                    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
                    setActive((Math.min(active, n - 1) + step + n) % n);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setDismissed(text);
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              aria-label="Message"
              placeholder={
                direct
                  ? `Message ${memberAgents[0]?.name}: ask for status, give new work, or say "stop T-12"`
                  : "Message the group. Type @ to pick an agent, or reply to one."
              }
              className="max-h-[180px] min-h-[24px] flex-1 resize-none bg-transparent py-1.5 text-[14px] leading-relaxed outline-none placeholder:text-faint"
            />
            {!direct && (
              <button
                type="button"
                onClick={() => {
                  setText(`${text}${text && !text.endsWith(" ") ? " " : ""}@`);
                  ref.current?.focus();
                }}
                className="mb-0.5 grid h-8 w-8 place-items-center rounded-lg text-faint hover:bg-sunken hover:text-ink"
                aria-label="Mention an agent"
                title="Mention an agent"
              >
                <AtSign size={16} />
              </button>
            )}
            {direct && (
              <MicButton
                chatId={chatId}
                onText={(w) => {
                  setText((t) => (t.trim() ? `${t.trimEnd()} ${w}` : w));
                  ref.current?.focus();
                }}
              />
            )}
            <button
              type="button"
              onClick={() => void send()}
              disabled={!text.trim() || sending}
              className="mb-0.5 grid h-8 w-8 place-items-center rounded-lg bg-ink text-white shadow-card hover:bg-ink-soft disabled:bg-stone-200 disabled:text-stone-400 disabled:shadow-none"
              aria-label="Send"
            >
              <ArrowUp size={16} style={{ strokeWidth: 2.25 }} />
            </button>
          </div>
        </div>
        <div className="mt-1.5 flex items-center px-1 text-[11px] text-faint">
          {error ? (
            <span className="text-red-700">{error}</span>
          ) : (
            <span>
              <kbd className="font-sans font-medium text-muted">Enter</kbd> to send ·{" "}
              <kbd className="font-sans font-medium text-muted">Shift + Enter</kbd> for a new line
            </span>
          )}
          <span className="ml-auto inline-flex items-center gap-1">
            <Lock size={10} /> Risky actions wait for approval
          </span>
        </div>
      </div>
    </div>
  );
}

/** The working agent's screen: its browser, call, or activity, beside the chat. */
function AgentScreen({ agentIds, onClose }: { agentIds: string[]; onClose: () => void }) {
  const screens = useStore((s) => s.screens);
  const status = useStore((s) => s.agentStatus);
  const agents = useStore((s) => s.agents);
  const tasks = useStore((s) => s.tasks);
  const withScreen = agentIds
    .filter((id) => screens[id])
    .sort((a, b) => Date.parse(screens[b]!.at) - Date.parse(screens[a]!.at));
  const [pick, setPick] = useState<string | null>(null);
  const id = pick && withScreen.includes(pick) ? pick : withScreen[0];
  const sc = id ? screens[id] : undefined;
  if (!id || !sc) return null;
  const st = status[id];
  // The task this screen came from, which may not be what the agent is doing now.
  const task = sc.taskId ? tasks[sc.taskId] : undefined;
  const live = (st?.status === "working" || st?.status === "on_call") && st.taskId === sc.taskId;
  return (
    <aside className="slide-in flex h-full w-[460px] shrink-0 flex-col overflow-hidden rounded-2xl bg-panel shadow-panel">
      <div className="flex items-center gap-2.5 px-4 pt-3.5 pb-3">
        <AgentAvatar id={id} size={28} showStatus={false} />
        <div className="min-w-0 leading-tight">
          <div className="font-semibold text-[13.5px]">{agents[id]?.name}'s screen</div>
          <div className="text-[11.5px] text-muted">
            {sc.screen.kind === "browser" ? "Its own browser" : live ? "Live call" : "Call ended"} · updated{" "}
            {since(sc.at)}
          </div>
        </div>
        {live && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 px-1.5 py-0.5 font-semibold text-[10px] text-red-700 tracking-wider ring-1 ring-red-200/70 ring-inset">
            <span className="h-1.5 w-1.5 rounded-full bg-red-500 pulse-dot" />
            LIVE
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          className="ml-auto grid h-7 w-7 place-items-center rounded-lg text-faint hover:bg-sunken hover:text-ink"
          aria-label="Close screen"
        >
          <X size={15} />
        </button>
      </div>
      {withScreen.length > 1 && (
        <div className="mx-4 mb-3 flex gap-1 rounded-xl bg-sunken p-1 ring-1 ring-line ring-inset">
          {withScreen.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setPick(a)}
              className={cx(
                "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-[12px]",
                a === id ? "bg-panel font-medium text-ink shadow-card" : "text-muted hover:text-ink",
              )}
            >
              <AgentAvatar id={a} size={16} showStatus={false} />
              {agents[a]?.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-4 pb-4">
        {sc.screen.kind === "browser" && (
          <>
            <div className="overflow-hidden rounded-xl bg-stone-100 shadow-raised ring-1 ring-black/[0.07]">
              <div className="flex items-center gap-1.5 px-3 py-2">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]/80" />
                <div className="ml-2 flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-white px-2 py-1 font-mono text-[10.5px] text-muted ring-1 ring-black/[0.05]">
                  <Lock size={10} className="shrink-0 text-faint" />
                  <span className="truncate">{sc.screen.url.replace(/^https?:\/\//, "")}</span>
                </div>
              </div>
              <img
                src={sc.screen.screenshot}
                alt={sc.screen.caption}
                className="block w-full border-black/[0.06] border-t bg-white"
              />
            </div>
            <div className="mt-3 flex items-start gap-2 text-[12.5px] text-ink-soft leading-relaxed">
              <Monitor size={14} className="mt-0.5 shrink-0 text-faint" />
              {sc.screen.caption}
            </div>
          </>
        )}
        {sc.screen.kind === "call" && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 rounded-xl bg-gradient-to-b from-orange-50 to-white px-3 py-2.5 ring-1 ring-orange-200/60">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-orange-500 text-white">
                <Phone size={15} />
              </span>
              <span className="font-medium text-[13px]">
                {live ? "Call in progress" : "Call ended"} · {sc.screen.party}
              </span>
            </div>
            {sc.screen.transcript.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: transcript lines are append-only
              <div key={`${i}-${l.who}`} className="text-[13px] leading-relaxed">
                <div className="font-medium text-[11.5px] text-muted">{l.who}</div>
                {l.text}
              </div>
            ))}
          </div>
        )}
        {task && (
          <div className="mt-4 flex items-center gap-2 rounded-xl bg-sunken px-3 py-2.5 text-[12px] ring-1 ring-line ring-inset">
            <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-muted ring-1 ring-line">
              {task.id}
            </span>
            <span className="min-w-0 flex-1 truncate text-ink-soft">{task.title}</span>
            <TaskStateChip task={task} />
          </div>
        )}
      </div>
    </aside>
  );
}

function Chip({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-sunken px-1.5 py-0.5 text-[11.5px] text-muted ring-1 ring-line ring-inset">
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function ChatView() {
  const chatId = useStore((s) => s.activeChat);
  const chat = useStore((s) => s.chats[chatId]);
  const agents = useStore((s) => s.agents);
  const users = useStore((s) => s.users);
  const kase = useStore((s) => (chat?.caseId ? s.cases[chat.caseId] : undefined));
  const screens = useStore((s) => s.screens);
  const count = useStore((s) => s.messages[chatId]?.length ?? 0);
  const loaded = useStore((s) => !!s.messages[chatId]);
  const list = useStore((s) => s.messages[chatId]);
  useSpokenReplies(chatId, list);
  const typing = useStore((s) => s.typing[chatId]?.text.length ?? 0);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [hideScreen, setHideScreen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const agentIds = useMemo(
    () => chat?.members.filter((m) => m.kind === "agent").map((m) => m.id) ?? [],
    [chat],
  );
  // A case chat shows only screens from its own tasks; an agent's own chat shows all of its work.
  const tasks = useStore((s) => s.tasks);
  const screenAgents = agentIds.filter((id) => {
    const sc = screens[id];
    if (!sc) return false;
    if (chat?.kind === "direct") return true;
    return !!sc.taskId && tasks[sc.taskId]?.chatId === chatId;
  });
  const lastScreen = screenAgents
    .map((id) => screens[id]?.at ?? "")
    .sort()
    .at(-1);

  // Stay pinned to the newest message as content grows (images included), unless the reader scrolled up.
  const pinned = useRef(true);
  const [behind, setBehind] = useState(false); // new messages arrived below while scrolled up
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-attach when the chat changes or its first messages arrive
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    pinned.current = true;
    setBehind(false);
    el.scrollTop = el.scrollHeight;
    const onScroll = () => {
      pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      if (pinned.current) setBehind(false);
    };
    const ro = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener("scroll", onScroll);
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, [chatId, count > 0]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (pinned.current) el.scrollTop = el.scrollHeight;
    else if (count > 0) setBehind(true);
  }, [count]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow streamed text only while pinned
  useEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [typing]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: clear the reply when switching chats
  useEffect(() => {
    setReplyTo(null);
  }, [chatId]);
  useEffect(() => {
    if (lastScreen) setHideScreen(false);
  }, [lastScreen]);

  if (!chat) return <div className="flex-1 rounded-2xl bg-panel shadow-panel" />;
  const direct = chat.kind === "direct";
  const agent = direct ? agents[agentIds[0]!] : undefined;
  const hasScreen = screenAgents.length > 0;
  const showScreen = !hideScreen && hasScreen;
  const open = kase && kase.status !== "closed";
  const dueIn = kase?.deadline ? Date.parse(kase.deadline) - Date.now() : null;

  return (
    <div className="flex h-full min-w-0 flex-1 gap-2">
      <section className="flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-panel shadow-panel">
        <header className="flex items-center gap-3 border-line border-b px-5 py-3">
          {direct && agent ? (
            <button
              type="button"
              onClick={() => openProfile(agent.id)}
              aria-label={`${agent.name}'s profile`}
              title={`${agent.name}'s profile`}
              className="rounded-[12px] hover:opacity-90"
            >
              <AgentAvatar id={agent.id} size={38} />
            </button>
          ) : (
            <div className="relative h-[38px] w-[38px] shrink-0">
              {agentIds.slice(0, 3).map((id, i) => (
                <div
                  key={id}
                  className="absolute rounded-[8px] ring-2 ring-white"
                  style={{ left: [0, 14, 5][i], top: [0, 5, 15][i], zIndex: 3 - i }}
                >
                  <AgentAvatar id={id} size={23} showStatus={false} />
                </div>
              ))}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="truncate font-semibold text-[15.5px] tracking-[-0.015em]">{chat.title}</h1>
              {direct && agent && <StatusPill id={agent.id} />}
              {kase && (
                <span
                  className={cx(
                    "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-px font-medium text-[10.5px] ring-1 ring-inset",
                    open
                      ? "bg-sky-50 text-sky-800 ring-sky-200/70"
                      : "bg-stone-100 text-stone-600 ring-stone-200",
                  )}
                >
                  <span className="font-mono">{kase.id}</span> · {open ? "Open" : "Closed"}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-muted">
              {direct && agent ? (
                <span className="truncate">{agent.job}</span>
              ) : kase ? (
                <>
                  <span className="truncate font-medium text-ink-soft">{kase.contact.name}</span>
                  {kase.contact.email && <Chip icon={<Mail size={11} />}>{kase.contact.email}</Chip>}
                  {kase.contact.phone && <Chip icon={<Phone size={11} />}>{kase.contact.phone}</Chip>}
                  {open && dueIn !== null && (
                    <span
                      className={cx(
                        "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] ring-1 ring-inset",
                        dueIn < 3_600_000
                          ? "bg-amber-50 text-amber-800 ring-amber-200/70"
                          : "bg-sunken text-muted ring-line",
                      )}
                      title={`Due ${time(kase.deadline!)}`}
                    >
                      <CalendarClock size={11} />
                      {dueIn > 0 ? `Due in ${duration(dueIn)}` : "Overdue"}
                    </span>
                  )}
                </>
              ) : (
                <span>{agentIds.length} agents</span>
              )}
            </div>
          </div>
          {!direct && (
            <div className="flex items-center -space-x-1">
              {chat.members
                .filter((m) => m.kind === "user")
                .slice(0, 3)
                .map((m) => (
                  <div key={m.id} className="rounded-[10px] ring-2 ring-white">
                    <UserAvatar name={users.find((u) => u.id === m.id)?.name ?? "?"} size={26} />
                  </div>
                ))}
            </div>
          )}
          {!showScreen && hasScreen && (
            <button
              type="button"
              onClick={() => setHideScreen(false)}
              className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-muted ring-1 ring-line hover:bg-sunken hover:text-ink"
            >
              <Monitor size={14} /> Show screen
            </button>
          )}
        </header>
        <div ref={scroller} className="flex-1 overflow-y-auto">
          <div>
            {loaded ? (
              <MessageList chatId={chatId} onReply={setReplyTo} />
            ) : (
              <div className="mx-auto max-w-[820px] space-y-5 px-6 py-6">
                {[0.9, 0.6, 0.75].map((w) => (
                  <div key={w} className="flex gap-3">
                    <div className="shimmer h-9 w-9 shrink-0 rounded-[11px]" />
                    <div className="flex-1 space-y-2 pt-1">
                      <div className="shimmer h-3 w-24 rounded" />
                      <div className="shimmer h-3 rounded" style={{ width: `${w * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {loaded && count === 0 && agent?.role === "lead" && <EmptyLead />}
            {loaded && count === 0 && agent && agent.role !== "lead" && (
              <div className="mx-auto mt-24 max-w-sm px-6 text-center">
                <div className="inline-block">
                  <AgentAvatar id={agent.id} size={52} showStatus={false} />
                </div>
                <div className="mt-3 font-semibold text-[15px]">{agent.name} hasn't had work yet</div>
                <p className="mt-1 text-[13px] text-muted leading-relaxed">
                  {agent.job}. Lead hands it tasks from cases, or you can message it here.
                </p>
              </div>
            )}
            {loaded && count === 0 && !direct && (
              <div className="mx-auto mt-24 max-w-sm px-6 text-center">
                <div className="inline-flex -space-x-2">
                  {agentIds.map((id) => (
                    <span key={id} className="rounded-[15px] ring-[3px] ring-white">
                      <AgentAvatar id={id} size={44} showStatus={false} />
                    </span>
                  ))}
                </div>
                <div className="mt-3 font-semibold text-[15px]">
                  {new Intl.ListFormat("en", { type: "conjunction" }).format(
                    agentIds.map((id) => agents[id]?.name ?? id),
                  )}{" "}
                  {agentIds.length > 1 ? "are" : "is"} here
                </div>
                <p className="mt-1 text-[13px] text-muted leading-relaxed">
                  Type @ and a name to give one of them work. Anything risky still waits for approval.
                </p>
              </div>
            )}
          </div>
        </div>
        {behind && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                const el = scroller.current;
                el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
              }}
              className="pop-in -translate-x-1/2 absolute bottom-2 left-1/2 z-10 flex h-8 items-center gap-1.5 rounded-full bg-ink px-3.5 font-medium text-[12.5px] text-white shadow-raised hover:bg-ink-soft"
            >
              New messages <ArrowDown size={14} />
            </button>
          </div>
        )}
        <Composer chatId={chatId} replyTo={replyTo} clearReply={() => setReplyTo(null)} />
      </section>
      {showScreen && <AgentScreen agentIds={screenAgents} onClose={() => setHideScreen(true)} />}
    </div>
  );
}

function EmptyLead() {
  const [busy, setBusy] = useState(false);
  const agents = useStore((s) => Object.values(s.agents));
  const demo = useStore((s) => s.vertical.demo);
  const customer = useStore((s) => s.vertical.labels.customer?.toLowerCase() ?? "customer");
  const name = (role: string) => agents.find((a) => a.role === role)?.name ?? role;
  const steps = [
    [`A ${customer} emails`, `${name("lead")} opens a case and a group chat`],
    ["The team works it", `${name("intake")} reads, ${name("portal")} files, ${name("comms")} drafts`],
    ["You approve", "Anything risky waits for a person"],
  ] as const;
  return (
    <div className="relative mx-auto mt-10 max-w-[620px] px-6 pb-10">
      <div className="dot-grid absolute inset-x-6 top-0 h-56 rounded-3xl [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_72%)]" />
      <div className="relative flex flex-col items-center pt-10 text-center">
        <div className="flex items-center -space-x-2">
          {agents.map((a, i) => (
            <div
              key={a.id}
              className="fade-in rounded-[14px] ring-4 ring-white"
              style={{
                animationDelay: `${i * 60}ms`,
                transform: `translateY(${[6, 0, -4, 0, 6][i] ?? 0}px)`,
              }}
            >
              <AgentAvatar id={a.id} size={46} showStatus={false} />
            </div>
          ))}
        </div>
        <h2 className="mt-6 font-semibold text-[22px] tracking-[-0.025em] [text-wrap:balance]">
          Your team is ready. Lead briefs you here.
        </h2>
        <p className="mt-2 max-w-[440px] text-[13.5px] text-muted leading-relaxed [text-wrap:pretty]">
          New emails, texts and calls open cases with their own group chats. Lead hands the work to the team,
          and anything that needs a person lands in Needs you.
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await api("/demo/start", { method: "POST", body: {} });
          }}
          className="group mt-6 inline-flex items-center gap-2 rounded-xl bg-ink py-2.5 pr-4 pl-3 font-medium text-[13.5px] text-white shadow-raised hover:bg-ink-soft disabled:opacity-60"
        >
          <span className="grid h-6 w-6 place-items-center rounded-lg bg-white/15">
            <Play size={12} className="fill-current" />
          </span>
          {busy
            ? "Starting the demo…"
            : `Play the demo: ${demo ? `${demo.from}'s email arrives` : `a ${customer}'s email arrives`}`}
        </button>
      </div>
      <ol className="relative mt-10 grid grid-cols-3 gap-px overflow-hidden rounded-2xl bg-line ring-1 ring-line">
        {steps.map(([title, body], i) => (
          <li key={title} className="bg-panel px-4 py-3.5">
            <div className="tnum font-mono text-[11px] text-faint">0{i + 1}</div>
            <div className="mt-1 font-medium text-[13px]">{title}</div>
            <div className="mt-0.5 text-[12px] text-muted leading-snug">{body}</div>
          </li>
        ))}
      </ol>
    </div>
  );
}
