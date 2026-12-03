import { RefreshCw, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import { ToolsAdmin } from "./components/Admin";
import { AgentsView } from "./components/Agents";
import { BrandMark } from "./components/Avatar";
import { ChatView } from "./components/ChatView";
import { AuditView, CustomerPhone, NeedsYouPanel, NewGroup } from "./components/Panels";
import { Sidebar } from "./components/Sidebar";
import { boot, useStore } from "./lib/store";

function Skeleton() {
  return (
    <div className="flex h-full gap-2 p-2" role="status" aria-busy="true" aria-label="Loading OpsDeck">
      <div className="flex w-[280px] shrink-0 flex-col gap-3 px-2 pt-3">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <div className="shimmer h-3.5 w-24 rounded" />
        </div>
        <div className="shimmer mt-3 h-10 rounded-xl" />
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-2.5" style={{ opacity: 1 - i * 0.15 }}>
            <div className="shimmer h-9 w-9 rounded-[11px]" />
            <div className="flex-1 space-y-1.5">
              <div className="shimmer h-3 w-20 rounded" />
              <div className="shimmer h-2.5 w-36 rounded" />
            </div>
          </div>
        ))}
      </div>
      <div className="flex-1 rounded-2xl bg-panel shadow-panel" />
    </div>
  );
}

export function App() {
  const ready = useStore((s) => s.ready);
  const view = useStore((s) => s.view);
  const [modal, setModal] = useState<"group" | "needs" | null>(null);
  const [phone, setPhone] = useState(false);
  const [error, setError] = useState("");

  const start = () => {
    setError("");
    boot().catch((e) => setError(String(e?.message ?? e)));
  };
  useEffect(start, []);

  if (error)
    return (
      <div className="grid h-full place-items-center p-8">
        <div className="pop-in w-full max-w-sm rounded-2xl bg-panel p-6 text-center shadow-panel">
          <div className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-stone-100 text-muted">
            <Unplug size={20} />
          </div>
          <div className="mt-3 font-semibold text-[15px]">Can't reach the OpsDeck API</div>
          <p className="mt-1 text-[13px] text-muted leading-relaxed">
            {error}. Check that{" "}
            <code className="rounded bg-stone-100 px-1 font-mono text-[12px]">bun run dev</code> is running,
            then try again.
          </p>
          <button
            type="button"
            onClick={start}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-ink px-3.5 py-2 font-medium text-[13px] text-white hover:bg-ink-soft"
          >
            <RefreshCw size={14} /> Try again
          </button>
        </div>
      </div>
    );
  if (!ready) return <Skeleton />;

  return (
    <div className="flex h-full">
      <Sidebar
        onNewGroup={() => setModal("group")}
        onNeedsYou={() => setModal("needs")}
        onPhone={() => setPhone(!phone)}
        phoneOpen={phone}
      />
      <main className="flex min-w-0 flex-1 py-2 pr-2">
        {view === "chat" && <ChatView />}
        {view === "audit" && <AuditView />}
        {view === "tools" && <ToolsAdmin />}
        {view === "agents" && <AgentsView />}
      </main>
      {modal === "group" && <NewGroup onClose={() => setModal(null)} />}
      {modal === "needs" && <NeedsYouPanel onClose={() => setModal(null)} />}
      {phone && <CustomerPhone onClose={() => setPhone(false)} />}
    </div>
  );
}
