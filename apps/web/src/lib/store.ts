import type {
  Agent,
  Approval,
  ApprovalRevision,
  Case,
  Chat,
  Message,
  NeedsYouItem,
  Receipt,
  RunEvent,
  Task,
  User,
} from "@opsdeck/shared";
import { useRef, useSyncExternalStore } from "react";
import { api } from "./api";

export type AgentRow = Agent & { capacity: number };
export type Screen = Extract<RunEvent, { type: "screen.updated" }>["screen"];

export interface Branding {
  product: string;
  color: string;
  logo: string | null;
}

export interface State {
  ready: boolean;
  branding: Branding;
  connected: boolean;
  vertical: {
    id: string;
    name: string;
    labels: Record<string, string>;
    examplePrompts: string[];
    /** Who the demo's first email is from, for the "Play the demo" button. */
    demo?: { from: string; subject: string } | null;
  };
  model: { name: string; mock: boolean };
  agents: Record<string, AgentRow>;
  users: User[];
  chats: Record<string, Chat>;
  cases: Record<string, Case>;
  tasks: Record<string, Task>;
  approvals: Record<string, Approval>;
  revisions: Record<string, ApprovalRevision[]>;
  needsYou: NeedsYouItem[];
  receipts: Record<string, Receipt>;
  messages: Record<string, Message[]>; // only for chats that have been opened
  lastMessage: Record<string, Message>;
  unread: Record<string, number>;
  agentStatus: Record<string, { status: string; label: string; taskId: string | null }>;
  screens: Record<string, { taskId: string | null; screen: Screen; at: string }>;
  typing: Record<string, { agentId: string; text: string }>; // by chat
  activeChat: string;
  view: "chat" | "audit" | "tools" | "agents";
  profile: string | null; // the agent shown on the Agents page
  lastSeq: number;
}

let state: State = {
  ready: false,
  branding: { product: "OpsDeck", color: "#1a1917", logo: null },
  connected: false,
  vertical: { id: "", name: "", labels: {}, examplePrompts: [] },
  model: { name: "", mock: true },
  agents: {},
  users: [],
  chats: {},
  cases: {},
  tasks: {},
  approvals: {},
  revisions: {},
  needsYou: [],
  receipts: {},
  messages: {},
  lastMessage: {},
  unread: {},
  agentStatus: {},
  screens: {},
  typing: {},
  activeChat: "dm-lead",
  view: "chat",
  profile: null,
  lastSeq: 0,
};

const listeners = new Set<() => void>();
export function setState(fn: (s: State) => Partial<State>) {
  state = { ...state, ...fn(state) };
  for (const l of listeners) l();
}
export const getState = () => state;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

function shallowEqual(a: unknown, b: unknown) {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Subscribe to a slice of state. Selectors may build new arrays or objects; a result that is
 * shallowly equal to the last one is returned as the same reference, so React doesn't loop.
 */
export function useStore<T>(select: (s: State) => T): T {
  const cache = useRef<{ value: T } | null>(null);
  return useSyncExternalStore(subscribe, () => {
    const next = select(state);
    if (cache.current && shallowEqual(cache.current.value, next)) return cache.current.value;
    cache.current = { value: next };
    return next;
  });
}

const byId = <T extends { id: string }>(xs: T[]) => Object.fromEntries(xs.map((x) => [x.id, x]));

interface Bootstrap {
  branding?: Branding;
  vertical: State["vertical"];
  model: State["model"];
  agents: AgentRow[];
  users: User[];
  chats: Chat[];
  cases: Case[];
  tasks: Task[];
  approvals: Approval[];
  revisions: Record<string, ApprovalRevision[]>;
  needsYou: NeedsYouItem[];
  receipts: Receipt[];
  lastMessages: Record<string, Message>;
  lastSeq: number;
}

export async function boot() {
  const b = await api<Bootstrap>("/bootstrap");
  const status: State["agentStatus"] = {};
  for (const a of b.agents) {
    const mine = b.tasks.filter((t) => t.agentId === a.id);
    const running = mine.find((t) => t.state === "running");
    const waiting = mine.find((t) => t.state === "waiting");
    status[a.id] = running
      ? { status: "working", label: "Working", taskId: running.id }
      : waiting
        ? { status: "waiting", label: "Waiting", taskId: waiting.id }
        : { status: "idle", label: "Idle", taskId: null };
  }
  if (b.branding) setBranding(b.branding);
  setState(() => ({
    ready: true,
    vertical: b.vertical,
    model: b.model,
    agents: byId(b.agents),
    users: b.users,
    chats: byId(b.chats),
    cases: byId(b.cases),
    tasks: byId(b.tasks),
    approvals: byId(b.approvals),
    revisions: b.revisions,
    needsYou: b.needsYou,
    receipts: Object.fromEntries(b.receipts.map((r) => [r.id, r])),
    lastMessage: b.lastMessages,
    agentStatus: status,
    lastSeq: b.lastSeq,
  }));
  connect();
  await openChat(state.activeChat);
}

let source: EventSource | null = null;
function connect() {
  source?.close();
  source = new EventSource(`/api/events?after=${state.lastSeq}`);
  source.onopen = () => setState(() => ({ connected: true }));
  source.onerror = () => setState(() => ({ connected: false })); // EventSource retries with Last-Event-ID
  source.onmessage = (ev) => {
    const e = JSON.parse(ev.data) as RunEvent;
    if (typeof e.seq === "number" && e.seq <= state.lastSeq) return;
    apply(e);
  };
}

export async function openChat(chatId: string) {
  setState((s) => ({ activeChat: chatId, view: "chat", unread: { ...s.unread, [chatId]: 0 } }));
  if (!state.messages[chatId]) {
    const ms = await api<Message[]>(`/chats/${chatId}/messages`);
    setState((s) => ({ messages: { ...s.messages, [chatId]: ms } }));
  }
}

function apply(e: RunEvent) {
  setState((s) => {
    const next: Partial<State> = { lastSeq: e.seq ?? s.lastSeq };
    switch (e.type) {
      case "chat.upserted":
        next.chats = { ...s.chats, [e.chat.id]: e.chat };
        break;
      case "agent.upserted":
        next.agents = { ...s.agents, [e.agent.id]: { ...s.agents[e.agent.id], ...e.agent } };
        break;
      case "case.upserted":
        next.cases = { ...s.cases, [e.case.id]: e.case };
        break;
      case "task.upserted":
        next.tasks = { ...s.tasks, [e.task.id]: e.task };
        break;
      case "approval.upserted":
        next.approvals = { ...s.approvals, [e.approval.id]: e.approval };
        next.revisions = { ...s.revisions, [e.approval.id]: e.revisions };
        break;
      case "needs_you.updated":
        next.needsYou = e.items;
        break;
      case "receipt.created":
        next.receipts = { ...s.receipts, [e.receipt.id]: e.receipt };
        break;
      case "agent.status":
        next.agentStatus = {
          ...s.agentStatus,
          [e.agentId]: { status: e.status, label: e.label, taskId: e.taskId },
        };
        break;
      case "screen.updated":
        next.screens = { ...s.screens, [e.agentId]: { taskId: e.taskId, screen: e.screen, at: e.at } };
        break;
      case "message.delta": {
        const cur = s.typing[e.chatId];
        next.typing = {
          ...s.typing,
          [e.chatId]: { agentId: e.agentId, text: (cur?.agentId === e.agentId ? cur.text : "") + e.text },
        };
        break;
      }
      case "message.created": {
        const m = e.message;
        const list = s.messages[m.chatId];
        if (list && !list.some((x) => x.id === m.id))
          next.messages = { ...s.messages, [m.chatId]: [...list, m] };
        if (!m.folded) {
          next.lastMessage = { ...s.lastMessage, [m.chatId]: m };
          if (m.chatId !== s.activeChat)
            next.unread = { ...s.unread, [m.chatId]: (s.unread[m.chatId] ?? 0) + 1 };
        }
        if (m.author.kind === "agent" && s.typing[m.chatId]?.agentId === m.author.id) {
          const { [m.chatId]: _, ...rest } = s.typing;
          next.typing = rest;
        }
        break;
      }
    }
    return next;
  });
}

export const navigate = (view: State["view"]) => setState(() => ({ view }));

/** The deployment's name, color and logo: shown in the sidebar and the tab title. */
export function setBranding(b: Branding) {
  setState(() => ({ branding: b }));
  document.title = b.product;
  document.documentElement.style.setProperty("--color-brand", b.color);
}
