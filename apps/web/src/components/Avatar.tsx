import { AppWindow, Bot, Compass, type LucideIcon, Mail, Phone, ScanSearch } from "lucide-react";
import { cx } from "../lib/format";
import { useStore } from "../lib/store";

/** Each role has its own glyph, so a team in any vertical reads the same way. */
const ROLE_ICON: Record<string, LucideIcon> = {
  lead: Compass,
  intake: ScanSearch,
  portal: AppWindow,
  comms: Mail,
  phone: Phone,
  outside: Bot,
};

const STATUS_DOT: Record<string, string> = {
  working: "bg-emerald-500",
  on_call: "bg-orange-500",
  waiting: "bg-amber-400",
  idle: "bg-stone-300",
  offline: "bg-stone-200",
};

const tile = (color: string) => ({
  background: `linear-gradient(150deg, color-mix(in oklab, ${color} 86%, white), color-mix(in oklab, ${color} 84%, black))`,
  boxShadow: `inset 0 1px 0 rgb(255 255 255 / 0.28), inset 0 0 0 1px rgb(0 0 0 / 0.06), 0 1px 2px color-mix(in oklab, ${color} 30%, transparent)`,
});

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
  const radius = Math.round(size * 0.3);
  if (!a)
    return (
      <div className="shrink-0 bg-stone-200" style={{ width: size, height: size, borderRadius: radius }} />
    );
  const Icon = ROLE_ICON[a.role];
  const isImage = /^(https?:|\/)/.test(a.avatar);
  const dot = Math.max(8, Math.round(size * 0.3));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <div
        className="grid h-full w-full place-items-center overflow-hidden text-white"
        style={{ ...tile(a.color), borderRadius: radius }}
      >
        {isImage ? (
          <img src={a.avatar} alt="" className="h-full w-full object-cover" />
        ) : Icon ? (
          <Icon size={Math.round(size * 0.5)} style={{ strokeWidth: 2 }} aria-hidden />
        ) : (
          <span className="font-semibold" style={{ fontSize: size * 0.42 }}>
            {a.name[0]}
          </span>
        )}
      </div>
      {showStatus && st && (
        <span className="absolute" style={{ width: dot, height: dot, right: -2, bottom: -2 }}>
          {st.status === "working" && (
            <span className="ping absolute inset-0 rounded-full bg-emerald-400 opacity-60" />
          )}
          <span
            className={cx(
              "absolute inset-0 rounded-full ring-2 ring-[var(--avatar-ring,white)]",
              STATUS_DOT[st.status] ?? "bg-stone-300",
            )}
          />
        </span>
      )}
    </div>
  );
}

const USER_TONES = ["#57534e", "#44403c", "#5b5147", "#4a4f55"];

export function UserAvatar({ name, size = 32 }: { name: string; size?: number }) {
  const initials = name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const tone = USER_TONES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % USER_TONES.length]!;
  return (
    <div
      className="grid shrink-0 place-items-center font-semibold text-white tracking-tight"
      style={{
        ...tile(tone),
        width: size,
        height: size,
        fontSize: size * 0.36,
        borderRadius: Math.round(size * 0.3),
      }}
    >
      {initials}
    </div>
  );
}

export function StatusPill({ id }: { id: string }) {
  const st = useStore((s) => s.agentStatus[id]);
  if (!st || st.status === "idle") return null;
  const tone =
    st.status === "waiting"
      ? "text-amber-800 bg-amber-50 ring-amber-200/70"
      : st.status === "on_call"
        ? "text-orange-800 bg-orange-50 ring-orange-200/70"
        : "text-emerald-800 bg-emerald-50 ring-emerald-200/70";
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-px font-medium text-[10.5px] ring-1 ring-inset",
        tone,
      )}
    >
      <span
        className={cx(
          "h-1.5 w-1.5 rounded-full",
          STATUS_DOT[st.status],
          st.status === "working" && "pulse-dot",
        )}
      />
      {st.label}
    </span>
  );
}

/**
 * The brand mark: the deployment's logo (an emoji or a few letters) on its color, or by default
 * the OpsDeck deck of cards, the top one dealt, tinted with the brand color.
 */
export function BrandMark({
  size = 28,
  color,
  logo,
}: {
  size?: number;
  color?: string;
  logo?: string | null;
}) {
  const brand = useStore((s) => s.branding);
  const fill = color ?? brand.color;
  const mark = logo === undefined ? brand.logo : logo;
  if (mark)
    return (
      <span
        aria-hidden
        className="grid shrink-0 place-items-center font-semibold text-white"
        style={{
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.3),
          background: `linear-gradient(135deg, color-mix(in oklab, ${fill} 82%, white), ${fill})`,
          fontSize: Math.round(size * (/\p{Extended_Pictographic}/u.test(mark) ? 0.56 : 0.4)),
        }}
      >
        {mark}
      </span>
    );
  const id = `bm-${fill.replace("#", "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={`color-mix(in oklab, ${fill} 80%, white)`} />
          <stop offset="1" stopColor={fill} />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <rect x="10" y="8.5" width="12" height="3" rx="1.5" fill="#fff" opacity=".45" />
      <rect x="8" y="13" width="16" height="11" rx="3" fill="#fff" />
      <rect x="11" y="16.5" width="7" height="1.6" rx=".8" fill={fill} opacity=".35" />
      <rect x="11" y="19.4" width="4.5" height="1.6" rx=".8" fill={fill} opacity=".2" />
    </svg>
  );
}
