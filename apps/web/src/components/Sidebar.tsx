import type { Chat, Message } from "@opsdeck/shared";
import { Bell, ChevronsUpDown, ClipboardList, Plus, Smartphone, Users, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { getUser, setUser } from "../lib/api";
import { ago, cx } from "../lib/format";
import { boot, navigate, openChat, setState, useStore } from "../lib/store";
import { AgentAvatar, BrandMark, StatusPill, UserAvatar } from "./Avatar";
import { VerticalSwitcher } from "./VerticalSwitcher";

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
  else if (p?.type === "delivery")
    text =
      p.channel === "call"
        ? `on the call: ${p.body}`
        : `${p.channel === "email" ? "emailed" : "texted"} ${p.to}`;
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
  const closed = kase?.status === "closed";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cx(
        "group relative flex w-full items-center gap-2.5 rounded-xl px-2 py-[7px] text-left [--avatar-ring:var(--color-canvas)]",
        active ? "bg-panel shadow-card ring-1 ring-black/[0.04] [--avatar-ring:white]" : "hover:bg-white/55",
      )}
    >
      {isDirect ? (
        <AgentAvatar id={agentIds[0]!} size={34} />
      ) : (
        <div className={cx("relative h-[34px] w-[34px] shrink-0", closed && "opacity-60 grayscale-[0.4]")}>
          {agentIds.slice(0, 3).map((id, i) => (
            <div
              key={id}
              className="absolute rounded-[8px] ring-2 ring-[var(--avatar-ring)]"
              style={{ left: [0, 12, 4][i], top: [0, 4, 13][i], zIndex: 3 - i }}
            >
              <AgentAvatar id={id} size={21} showStatus={false} />
            </div>
          ))}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span
            className={cx(
              "truncate text-[13.5px] tracking-[-0.005em]",
              unread ? "font-semibold text-ink" : "font-medium text-ink-soft",
              closed && !unread && "text-muted",
            )}
          >
            {chat.title}
          </span>
          {isDirect && <StatusPill id={agentIds[0]!} />}
          {closed && (
            <span className="shrink-0 rounded bg-black/[0.05] px-1 py-px font-medium text-[10px] text-muted">
              Closed
            </span>
          )}
          <span className="tnum ml-auto shrink-0 pl-1 text-[11px] text-faint">
            {last ? ago(last.createdAt) : ""}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className={cx("truncate text-[12.5px]", unread ? "text-ink-soft" : "text-muted")}>
            {preview(last, name) || (isDirect ? agents[agentIds[0]!]?.job : "")}
          </span>
          {unread > 0 && (
            <span className="tnum ml-auto grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-ink px-1 font-semibold text-[10.5px] text-white">
              {unread}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mt-4 mb-1 flex h-6 items-center px-2">
      <span className="font-medium text-[11.5px] text-faint tracking-wide">{children}</span>
      {action}
    </div>
  );
}

function IconButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cx(
        "grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-white/70 hover:text-ink",
        active && "bg-panel text-ink shadow-card",
      )}
    >
      {children}
    </button>
  );
}

export function Sidebar({
  onNewGroup,
  onNeedsYou,
  onPhone,
  phoneOpen,
}: {
  onNewGroup: () => void;
  onNeedsYou: () => void;
  onPhone: () => void;
  phoneOpen: boolean;
}) {
  const chats = useStore((s) => s.chats);
  const agents = useStore((s) => s.agents);
  const active = useStore((s) => s.activeChat);
  const view = useStore((s) => s.view);
  const needs = useStore((s) => s.needsYou);
  const users = useStore((s) => s.users);
  const connected = useStore((s) => s.connected);
  const model = useStore((s) => s.model);
  const product = useStore((s) => s.branding.product);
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
  const approvals = needs.filter((n) => n.kind === "approval").length;
  const questions = needs.length - approvals;
  const meId = getUser();
  const me = users.find((u) => u.id === meId) ?? users[0];

  const go = (id: string) => void openChat(id);
  return (
    <aside className="flex h-full w-[280px] shrink-0 flex-col">
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
        <BrandMark />
        <div className="min-w-0 leading-tight">
          <div className="truncate font-semibold text-[15px] tracking-[-0.015em]">{product}</div>
          <VerticalSwitcher />
        </div>
        <span
          className={cx(
            "ml-auto inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium text-[10.5px]",
            connected ? "bg-white/60 text-muted" : "bg-amber-100 text-amber-800",
          )}
        >
          <span className="relative flex h-1.5 w-1.5">
            {connected && <span className="ping absolute inset-0 rounded-full bg-emerald-400" />}
            <span
              className={cx(
                "relative h-1.5 w-1.5 rounded-full",
                connected ? "bg-emerald-500" : "bg-amber-500 pulse-dot",
              )}
            />
          </span>
          {connected ? "Live" : "Reconnecting"}
        </span>
      </div>

      <div className="px-2">
        <button
          type="button"
          onClick={onNeedsYou}
          className={cx(
            "group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left",
            needs.length
              ? "bg-gradient-to-b from-amber-50 to-amber-100/70 text-amber-950 shadow-card ring-1 ring-amber-300/60 hover:ring-amber-400/70"
              : "text-muted hover:bg-white/55",
          )}
        >
          <span
            className={cx(
              "grid h-7 w-7 place-items-center rounded-lg",
              needs.length ? "bg-amber-400 text-amber-950" : "bg-white/60",
            )}
          >
            <Bell size={15} />
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block font-semibold text-[13.5px]">Needs you</span>
            <span
              className={cx("block truncate text-[11.5px]", needs.length ? "text-amber-800" : "text-faint")}
            >
              {needs.length
                ? [
                    approvals && `${approvals} approval${approvals > 1 ? "s" : ""}`,
                    questions && `${questions} question${questions > 1 ? "s" : ""}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "You're all caught up"}
            </span>
          </span>
          {needs.length > 0 && (
            <span className="tnum grid h-5 min-w-5 place-items-center rounded-full bg-amber-950 px-1.5 font-semibold text-[11px] text-amber-50">
              {needs.length}
            </span>
          )}
        </button>
      </div>

      <nav aria-label="Chats" className="mt-1 flex-1 overflow-y-auto px-2 pb-2">
        <div className="mt-2 space-y-0.5">
          {pinned.map((c) => (
            <Row key={c.id} chat={c} active={view === "chat" && active === c.id} onClick={() => go(c.id)} />
          ))}
        </div>
        <SectionLabel>Agents</SectionLabel>
        <div className="space-y-0.5">
          {direct.map((c) => (
            <Row key={c.id} chat={c} active={view === "chat" && active === c.id} onClick={() => go(c.id)} />
          ))}
        </div>
        <SectionLabel
          action={
            <button
              type="button"
              onClick={onNewGroup}
              title="New group chat"
              aria-label="New group chat"
              className="ml-auto grid h-6 w-6 place-items-center rounded-md text-muted hover:bg-white hover:text-ink hover:shadow-card"
            >
              <Plus size={14} />
            </button>
          }
        >
          Cases and groups
          {groups.length > 0 && <span className="tnum ml-1.5 text-faint/80">{groups.length}</span>}
        </SectionLabel>
        {groups.length === 0 && (
          <div className="mx-1 rounded-xl border border-line-strong border-dashed px-3 py-3 text-[12.5px] text-muted leading-relaxed">
            Each new email, text or call opens a case here, with its own group chat.
          </div>
        )}
        <div className="space-y-0.5">
          {groups.map((c) => (
            <Row key={c.id} chat={c} active={view === "chat" && active === c.id} onClick={() => go(c.id)} />
          ))}
        </div>
      </nav>

      <div className="space-y-1.5 px-2 pt-1.5 pb-3">
        <div className="flex items-center gap-1 px-1">
          <button
            type="button"
            onClick={onPhone}
            aria-pressed={phoneOpen}
            title="Demo: play a customer who texts or emails the agency"
            className={cx(
              "flex h-8 min-w-0 flex-1 items-center gap-2 whitespace-nowrap rounded-lg px-2 text-[12.5px] text-muted hover:bg-white/70 hover:text-ink",
              phoneOpen && "bg-panel text-ink shadow-card",
            )}
          >
            <Smartphone size={15} className="shrink-0" /> Customer's phone
          </button>
          <IconButton label="Agents" active={view === "agents"} onClick={() => navigate("agents")}>
            <Users size={15} />
          </IconButton>
          <IconButton label="Audit log" active={view === "audit"} onClick={() => navigate("audit")}>
            <ClipboardList size={15} />
          </IconButton>
          <IconButton label="Connected tools" active={view === "tools"} onClick={() => navigate("tools")}>
            <Wrench size={15} />
          </IconButton>
        </div>
        <label className="relative flex cursor-pointer items-center gap-2.5 rounded-xl bg-white/60 px-2 py-1.5 ring-1 ring-black/[0.04] hover:bg-white">
          {me && <UserAvatar name={me.name} size={30} />}
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate font-medium text-[13px]">{me?.name}</span>
            <span className="block truncate text-[11.5px] text-muted">
              <span className="capitalize">{me?.role}</span> ·{" "}
              <span
                title={model.mock ? "Scripted mock model: no key, no cost" : model.name}
                className="font-mono"
              >
                {model.mock ? "mock model" : model.name.split("/").at(-1)}
              </span>
            </span>
          </span>
          <ChevronsUpDown size={14} className="text-faint" />
          <select
            aria-label="Signed in as"
            className="absolute inset-0 cursor-pointer opacity-0"
            defaultValue={meId}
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
        </label>
      </div>
    </aside>
  );
}
