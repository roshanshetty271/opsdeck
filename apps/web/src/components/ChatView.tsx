import type { Message } from "@opsdeck/shared";
import { Globe, Monitor, Play, Send, Users, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { ago, cx, time } from "../lib/format";
import { useStore } from "../lib/store";
import { AgentAvatar, StatusPill, UserAvatar } from "./Avatar";
import { MessageList } from "./Messages";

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
  const suggestions =
    query !== undefined && chat?.kind === "group"
      ? memberAgents.filter((a) => a.name.toLowerCase().startsWith(query.toLowerCase()))
      : [];
  const direct = chat?.kind === "direct";

  useEffect(() => {
    if (replyTo) ref.current?.focus();
  }, [replyTo]);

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

  return (
    <div className="border-line border-t bg-panel px-5 pt-2.5 pb-3">
      {replyTo && (
        <div className="mb-1.5 flex items-center gap-2 rounded-lg bg-stone-50 px-2.5 py-1 text-[12px] text-muted">
          Replying to {replyTo.author.kind === "agent" ? agents[replyTo.author.id]?.name : "message"}
          <button
            type="button"
            onClick={clearReply}
            className="ml-auto text-faint hover:text-ink"
            aria-label="Cancel reply"
          >
            <X size={13} />
          </button>
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="mb-1.5 flex gap-1">
          {suggestions.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setText(text.replace(/@\w*$/, `@${a.name} `))}
              className="flex items-center gap-1.5 rounded-full border border-line bg-white px-2 py-0.5 text-[12.5px] hover:border-stone-400"
            >
              <AgentAvatar id={a.id} size={18} showStatus={false} /> {a.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2 rounded-xl border border-line bg-white px-3 py-2 focus-within:border-stone-400">
        <textarea
          ref={ref}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={
            direct
              ? `Message ${memberAgents[0]?.name}: ask for status, give new work, or say "stop T-12"`
              : "Message the group. Type @ to pick an agent, or reply to one."
          }
          className="max-h-40 min-h-[24px] flex-1 resize-none bg-transparent text-[14px] outline-none placeholder:text-faint"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={!text.trim() || sending}
          className="rounded-lg bg-ink p-1.5 text-white disabled:opacity-30"
          aria-label="Send"
        >
          <Send size={15} />
        </button>
      </div>
      {error && <div className="mt-1 text-[12px] text-red-700">{error}</div>}
      {direct && memberAgents[0]?.role === "lead" && !text && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {examples.slice(1).map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setText(ex)}
              className="rounded-full border border-line bg-white px-2.5 py-0.5 text-[12px] text-muted hover:text-ink"
            >
              {ex}
            </button>
          ))}
        </div>
      )}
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
  const task = st?.taskId ? tasks[st.taskId] : undefined;
  return (
    <aside className="slide-in flex h-full w-[440px] shrink-0 flex-col border-line border-l bg-panel">
      <div className="flex items-center gap-2 border-line border-b px-4 py-2.5">
        <Monitor size={15} className="text-muted" />
        <span className="font-medium text-[13.5px]">{agents[id]?.name}'s screen</span>
        <StatusPill id={id} />
        <button
          type="button"
          onClick={onClose}
          className="ml-auto rounded p-1 text-faint hover:bg-stone-100 hover:text-ink"
          aria-label="Close screen"
        >
          <X size={15} />
        </button>
      </div>
      {withScreen.length > 1 && (
        <div className="flex gap-1 border-line border-b px-3 py-1.5">
          {withScreen.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setPick(a)}
              className={cx(
                "flex items-center gap-1 rounded-md px-2 py-0.5 text-[12px]",
                a === id ? "bg-stone-100 font-medium" : "text-muted",
              )}
            >
              <AgentAvatar id={a} size={16} showStatus={false} />
              {agents[a]?.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 overflow-y-auto p-3">
        {sc.screen.kind === "browser" && (
          <div className="overflow-hidden rounded-lg border border-line shadow-sm">
            <div className="flex items-center gap-1.5 border-line border-b bg-stone-50 px-2.5 py-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-red-300" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-300" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-300" />
              <div className="ml-2 flex min-w-0 flex-1 items-center gap-1 rounded bg-white px-2 py-0.5 font-mono text-[11px] text-muted">
                <Globe size={11} className="shrink-0" />
                <span className="truncate">{sc.screen.url.replace(/^https?:\/\//, "")}</span>
              </div>
            </div>
            <img src={sc.screen.screenshot} alt={sc.screen.caption} className="block w-full" />
          </div>
        )}
        {sc.screen.kind === "browser" && (
          <div className="mt-2 text-[12.5px] text-muted">{sc.screen.caption}</div>
        )}
        {sc.screen.kind === "call" && (
          <div className="space-y-2">
            {sc.screen.transcript.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: transcript lines are append-only
              <div key={`${i}-${l.who}`} className="text-[13px]">
                <b>{l.who}:</b> {l.text}
              </div>
            ))}
          </div>
        )}
        {task && (
          <div className="mt-3 rounded-lg bg-stone-50 px-3 py-2 text-[12px] text-muted">
            <span className="font-mono">{task.id}</span> {task.title} · updated {ago(sc.at)} ago
          </div>
        )}
      </div>
    </aside>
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
  const typing = useStore((s) => s.typing[chatId]?.text.length ?? 0);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [hideScreen, setHideScreen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const agentIds = useMemo(
    () => chat?.members.filter((m) => m.kind === "agent").map((m) => m.id) ?? [],
    [chat],
  );
  const lastScreen = agentIds
    .map((id) => screens[id]?.at ?? "")
    .sort()
    .at(-1);

  // Stay pinned to the newest message as content grows (images included), unless the reader scrolled up.
  const pinned = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-attach when the chat changes or its first messages arrive
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    pinned.current = true;
    el.scrollTop = el.scrollHeight;
    const onScroll = () => {
      pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when messages or streamed text change
  useEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [count, typing]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: clear the reply when switching chats
  useEffect(() => {
    setReplyTo(null);
  }, [chatId]);
  useEffect(() => {
    if (lastScreen) setHideScreen(false);
  }, [lastScreen]);

  if (!chat) return <div className="flex-1" />;
  const direct = chat.kind === "direct";
  const agent = direct ? agents[agentIds[0]!] : undefined;
  const showScreen = !hideScreen && agentIds.some((id) => screens[id]);

  return (
    <div className="flex h-full min-w-0 flex-1">
      <div className="flex h-full min-w-0 flex-1 flex-col bg-panel">
        <header className="flex items-center gap-3 border-line border-b px-5 py-2.5">
          {direct && agent ? (
            <AgentAvatar id={agent.id} size={36} />
          ) : (
            <Users size={18} className="text-muted" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-semibold text-[15px]">{chat.title}</span>
              {direct && agent && <StatusPill id={agent.id} />}
            </div>
            <div className="truncate text-[12px] text-muted">
              {direct && agent
                ? agent.job
                : kase
                  ? `${kase.contact.name}${kase.contact.email ? ` · ${kase.contact.email}` : ""}${kase.contact.phone ? ` · ${kase.contact.phone}` : ""}${kase.deadline && kase.status !== "closed" ? ` · due ${time(kase.deadline)}` : ""}`
                  : `${agentIds.length} agents`}
            </div>
          </div>
          {!direct && (
            <div className="ml-auto flex items-center -space-x-1.5">
              {agentIds.map((id) => (
                <div key={id} className="rounded-full ring-2 ring-white">
                  <AgentAvatar id={id} size={26} />
                </div>
              ))}
              {chat.members
                .filter((m) => m.kind === "user")
                .slice(0, 3)
                .map((m) => (
                  <div key={m.id} className="rounded-full ring-2 ring-white">
                    <UserAvatar name={users.find((u) => u.id === m.id)?.name ?? "?"} size={26} />
                  </div>
                ))}
            </div>
          )}
          {!showScreen && agentIds.some((id) => screens[id]) && (
            <button
              type="button"
              onClick={() => setHideScreen(false)}
              className="ml-2 flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[12px] text-muted hover:text-ink"
            >
              <Monitor size={13} /> Screen
            </button>
          )}
        </header>
        <div ref={scroller} className="flex-1 overflow-y-auto">
          <MessageList chatId={chatId} onReply={setReplyTo} />
          {count === 0 && agent?.role === "lead" && <EmptyLead />}
        </div>
        <Composer chatId={chatId} replyTo={replyTo} clearReply={() => setReplyTo(null)} />
      </div>
      {showScreen && <AgentScreen agentIds={agentIds} onClose={() => setHideScreen(true)} />}
    </div>
  );
}

function EmptyLead() {
  const [busy, setBusy] = useState(false);
  return (
    <div className="mx-auto mt-16 max-w-md px-6 text-center">
      <div className="text-[28px]">🧭</div>
      <div className="mt-2 font-semibold text-[16px]">Lead briefs you here</div>
      <p className="mt-1 text-[13.5px] text-muted">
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
        className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 font-medium text-[13px] text-white hover:opacity-90 disabled:opacity-50"
      >
        <Play size={14} /> Play the demo: Jordan Smith's email arrives
      </button>
    </div>
  );
}
