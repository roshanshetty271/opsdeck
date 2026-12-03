import { ChevronDown, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api, getUser } from "../lib/api";
import { cx } from "../lib/format";
import { useStore } from "../lib/store";

interface VerticalList {
  current: string;
  canSwitch: boolean;
  verticals: { id: string; name: string }[];
}

/**
 * The vertical under the product name doubles as the dropdown that swaps everything: team,
 * customers, portal, documents and data. Only an admin can switch; the server checks too.
 */
export function VerticalSwitcher() {
  const vertical = useStore((s) => s.vertical);
  const users = useStore((s) => s.users);
  const [list, setList] = useState<VerticalList | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<VerticalList>("/verticals")
      .then(setList)
      .catch(() => setList(null));
  }, []);

  const me = users.find((u) => u.id === getUser());
  const isAdmin = me?.role === "admin";
  const plain = <div className="truncate text-[11.5px] text-muted">{vertical.name}</div>;
  if (!list?.canSwitch || list.verticals.length < 2) return plain;

  const change = async (id: string) => {
    if (id === vertical.id) return;
    setError("");
    setBusy(true);
    try {
      await api("/admin/vertical", { body: { id } });
      window.location.reload();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  };

  return (
    <div className="min-w-0">
      <label
        className={cx(
          "group relative flex min-w-0 items-center gap-1 text-[11.5px] text-muted",
          isAdmin && !busy && "hover:text-ink",
        )}
        title={
          isAdmin ? "Switch the vertical (each has its own data)" : "Only an admin can switch the vertical"
        }
      >
        <select
          aria-label="Vertical"
          value={vertical.id}
          disabled={!isAdmin || busy}
          onChange={(e) => void change(e.target.value)}
          className="min-w-0 max-w-full cursor-pointer appearance-none truncate bg-transparent pr-3.5 focus-visible:outline-2 focus-visible:outline-ink disabled:cursor-default"
        >
          {list.verticals.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        {busy ? (
          <LoaderCircle size={11} className="pointer-events-none absolute right-0 animate-spin" />
        ) : (
          isAdmin && (
            <ChevronDown
              size={11}
              className="pointer-events-none absolute right-0 opacity-70 group-hover:opacity-100"
            />
          )
        )}
      </label>
      {busy && <div className="text-[10.5px] text-faint">Switching…</div>}
      {error && (
        <div role="alert" className="text-[10.5px] text-red-700">
          {error}
        </div>
      )}
    </div>
  );
}
