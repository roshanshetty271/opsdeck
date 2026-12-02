import type { Chat, Message } from "@opsdeck/shared";
import { Bell, ClipboardList, Plus, Smartphone, Wrench } from "lucide-react";
import { setUser } from "../lib/api";
import { ago, cx } from "../lib/format";
import { boot, navigate, openChat, setState, useStore } from "../lib/store";
import { AgentAvatar, StatusPill } from "./Avatar";

function preview(m: Message | undefined, agentName: (id: string) => string): string {
  if (!m) return "";
  const who =
    m.author.kind === "agent"
      ? agentName(m.author.id)
      : m.author.kind === "customer"
        ? m.author.name
        : m.author.kind === "user"
          ? "You"
          : "";
  const p = m.parts[0];
  let text = "";
  if (p?.type === "text") text = p.text;
  else if (p?.type === "handoff") text = `handed off: ${p.brief}`;
  else if (p?.type === "approval_card") text = "asked for approval";
  else if (p?.type === "task_card") text = `task ${p.taskId}`;
  else if (p?.type === "delivery") text = `${p.channel === "email" ? "emailed" : "texted"} ${p.to}`;
  else if (p?.type === "receipt") text = "closed the case";
  else if (p?.type === "screenshot") text = p.caption;
  return `${who ? `${who}: ` : ""}${text}`.replace(/\s+/g, " ");
}

function Row({ chat, onClick, active }: { chat: Chat; onClick: () => void; active: boolean }) {
  const last = useStore((s) => s.lastMessage[chat.id]);
  const unread = useStore((s) => s.unread[chat.id] ?? 0);
  const agents = useStore((s) => s.agents);
  const kase = useStore((s) => (chat.caseId ? s.cases[chat.caseId] : undefined));
  const agentIds = chat.members.filter((m) => m.kind === "agent").map((m) => m.id);
  const name = (id: string) => agents[id]?.name ?? id;
  const isDirect = chat.kind === "direct";
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "group flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors",
        active ? "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "hover:bg-white/60",
      )}
    >
      {isDirect ? (
        <AgentAvatar id={agentIds[0]!} size={34} />
      ) : (
        <div className="relative h-[34px] w-[34px] shrink-0">
          {agentIds.slice(0, 3).map((id, i) => (
            <div key={id} className="absolute" style={{ left: i * 9, top: i % 2 ? 9 : 0 }}>
              <AgentAvatar id={id} size={22} showStatus={false} />
            </div>
          ))}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className={cx("truncate text-[13.5px]", unread ? "font-semibold" : "font-medium")}>
            {chat.title}
          </span>
          {isDirect && <StatusPill id={agentIds[0]!} />}
          {kase?.status === "closed" && <span className="text-[10.5px] text-faint">closed</span>}
          <span className="ml-auto shrink-0 text-[11px] text-faint">{last ? ago(last.createdAt) : ""}</span>
        </div>
        <div className="flex items-center gap-1">
          <span className={cx("truncate text-[12.5px]", unread ? "text-ink" : "text-muted")}>
            {preview(last, name) || (isDirect ? agents[agentIds[0]!]?.job : "")}
          </span>
          {unread > 0 && (
            <span className="ml-auto grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-accent px-1 font-semibold text-[10.5px] text-white">
              {unread}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

export function Sidebar({
  onNewGroup,
  onNeedsYou,
  onPhone,
}: {
  onNewGroup: () => void;
  onNeedsYou: () => void;
  onPhone: () => void;
}) {
  const chats = useStore((s) => s.chats);
  const agents = useStore((s) => s.agents);
  const active = useStore((s) => s.activeChat);
  const view = useStore((s) => s.view);
  const needs = useStore((s) => s.needsYou.length);
  const users = useStore((s) => s.users);
  const connected = useStore((s) => s.connected);
  const model = useStore((s) => s.model);
  const vertical = useStore((s) => s.vertical);
  const last = useStore((s) => s.lastMessage);

  const all = Object.values(chats);
  const pinned = all.filter(
    (c) => c.kind === "direct" && agents[c.members.find((m) => m.kind === "agent")?.id ?? ""]?.pinned,
  );
  const direct = all.filter((c) => c.kind === "direct" && !pinned.includes(c));
  const groups = all
    .filter((c) => c.kind === "group")
    .sort(
      (a, b) =>
        Date.parse(last[b.id]?.createdAt ?? b.createdAt) - Date.parse(last[a.id]?.createdAt ?? a.createdAt),
    );
  const order = ["intake", "portal", "comms", "phone"];
  direct.sort(
    (a, b) =>
      order.indexOf(a.members.find((m) => m.kind === "agent")!.id) -
      order.indexOf(b.members.find((m) => m.kind === "agent")!.id),
  );

  const go = (id: string) => void openChat(id);
  return (
    <aside className="flex h-full w-[292px] shrink-0 flex-col border-line border-r bg-side">
      <div className="flex items-center gap-2 px-4 pt-4 pb-3">
        <div className="grid h-7 w-7 place-items-center rounded-lg bg-ink font-bold text-[13px] text-white">
          O
        </div>
        <div className="leading-tight">
          <div className="font-semibold text-[14.5px]">OpsDeck</div>
          <div className="text-[11px] text-muted">{vertical.name}</div>
        </div>
        <span
          title={connected ? "Live" : "Reconnecting"}
          className={cx(
            "ml-auto h-2 w-2 rounded-full",
            connected ? "bg-emerald-500" : "bg-amber-400 pulse-dot",
          )}
        />
      </div>

      <div className="px-2">
        <button
          type="button"
          onClick={onNeedsYou}
          className={cx(
            "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left font-medium text-[13.5px]",
            needs ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200" : "text-muted hover:bg-white/60",
          )}
        >
          <Bell size={16} />
          Needs you
          {needs > 0 && (
            <span className="ml-auto rounded-full bg-amber-500 px-1.5 font-semibold text-[11px] text-white">
              {needs}
            </span>
          )}
        </button>
      </div>

      <div className="mt-2 flex-1 overflow-y-auto px-2 pb-2">
        {pinned.map((c) => (
          <Row key={c.id} chat={c} active={view === "chat" && active === c.id} onClick={() => go(c.id)} />
        ))}
        <div className="mt-3 mb-1 px-2 font-semibold text-[11px] text-faint uppercase tracking-wider">
          Agents
        </div>
        {direct.map((c) => (
          <Row key={c.id} chat={c} active={view === "chat" && active === c.id} onClick={() => go(c.id)} />
        ))}
        <div className="mt-3 mb-1 flex items-center px-2">
          <span className="font-semibold text-[11px] text-faint uppercase tracking-wider">Group chats</span>
          <button
            type="button"
            onClick={onNewGroup}
            title="New group chat"
            className="ml-auto rounded-md p-1 text-muted hover:bg-white hover:text-ink"
          >
            <Plus size={15} />
          </button>
        </div>
        {groups.length === 0 && (
          <div className="px-2 py-1 text-[12.5px] text-faint">Cases open group chats here.</div>
        )}
        {groups.map((c) => (
          <Row key={c.id} chat={c} active={view === "chat" && active === c.id} onClick={() => go(c.id)} />
        ))}
      </div>

      <div className="space-y-1 border-line border-t p-2">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={onPhone}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[12.5px] text-muted hover:bg-white hover:text-ink"
          >
            <Smartphone size={14} /> Customer's phone
          </button>
          <button
            type="button"
            onClick={() => navigate("audit")}
            title="Audit log"
            className={cx(
              "rounded-lg p-1.5 text-muted hover:bg-white hover:text-ink",
              view === "audit" && "bg-white text-ink",
            )}
          >
            <ClipboardList size={15} />
          </button>
          <button
            type="button"
            onClick={() => navigate("tools")}
            title="Connected tools"
            className={cx(
              "rounded-lg p-1.5 text-muted hover:bg-white hover:text-ink",
              view === "tools" && "bg-white text-ink",
            )}
          >
            <Wrench size={15} />
          </button>
        </div>
        <div className="flex items-center gap-2 px-1">
          <select
            aria-label="Signed in as"
            className="min-w-0 flex-1 rounded-md border border-line bg-white px-1.5 py-1 text-[12.5px]"
            defaultValue={localStorage.getItem("opsdeck.user") ?? "u-maya"}
            onChange={(e) => {
              setUser(e.target.value);
              setState(() => ({ messages: {} }));
              void boot();
            }}
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} · {u.role}
              </option>
            ))}
          </select>
          <span
            title={model.mock ? "Scripted mock model: no key, no cost" : model.name}
            className="shrink-0 rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] text-muted"
          >
            {model.mock ? "mock" : model.name.split("/").at(-1)}
          </span>
        </div>
      </div>
    </aside>
  );
}
