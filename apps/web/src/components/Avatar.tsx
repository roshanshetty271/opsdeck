import { cx } from "../lib/format";
import { useStore } from "../lib/store";

const STATUS_COLOR: Record<string, string> = {
  working: "bg-emerald-500",
  on_call: "bg-orange-500",
  waiting: "bg-amber-400",
  idle: "bg-stone-300",
  offline: "bg-stone-200",
};

export function AgentAvatar({
  id,
  size = 36,
  showStatus = true,
}: {
  id: string;
  size?: number;
  showStatus?: boolean;
}) {
  const a = useStore((s) => s.agents[id]);
  const st = useStore((s) => s.agentStatus[id]);
  if (!a) return <div className="rounded-full bg-stone-200" style={{ width: size, height: size }} />;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <div
        className="grid h-full w-full place-items-center rounded-full"
        style={{
          background: `${a.color}18`,
          boxShadow: `inset 0 0 0 1.5px ${a.color}40`,
          fontSize: size * 0.48,
        }}
      >
        {a.avatar}
      </div>
      {showStatus && st && (
        <span
          className={cx(
            "absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-white",
            STATUS_COLOR[st.status] ?? "bg-stone-300",
            st.status === "working" && "pulse-dot",
          )}
          style={{ width: size * 0.3, height: size * 0.3 }}
        />
      )}
    </div>
  );
}

export function UserAvatar({ name, size = 32 }: { name: string; size?: number }) {
  const initials = name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2);
  return (
    <div
      className="grid shrink-0 place-items-center rounded-full bg-stone-800 font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {initials}
    </div>
  );
}

export function StatusPill({ id }: { id: string }) {
  const st = useStore((s) => s.agentStatus[id]);
  if (!st || st.status === "idle") return null;
  const color =
    st.status === "waiting"
      ? "text-amber-700 bg-amber-50"
      : st.status === "on_call"
        ? "text-orange-700 bg-orange-50"
        : "text-emerald-700 bg-emerald-50";
  return <span className={cx("rounded-full px-1.5 py-px font-medium text-[10.5px]", color)}>{st.label}</span>;
}
