import { useEffect, useState } from "react";
import { ChatView } from "./components/ChatView";
import { AuditView, CustomerPhone, NeedsYouPanel, NewGroup, ToolsView } from "./components/Panels";
import { Sidebar } from "./components/Sidebar";
import { boot, useStore } from "./lib/store";

export function App() {
  const ready = useStore((s) => s.ready);
  const view = useStore((s) => s.view);
  const [modal, setModal] = useState<"group" | "needs" | null>(null);
  const [phone, setPhone] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    boot().catch((e) => setError(String(e?.message ?? e)));
  }, []);

  if (error)
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <div className="font-semibold">Can't reach the OpsDeck API</div>
          <div className="mt-1 text-[13px] text-muted">{error}. Is `bun run dev` running?</div>
        </div>
      </div>
    );
  if (!ready) return <div className="grid h-full place-items-center text-faint">Loading OpsDeck…</div>;

  return (
    <div className="flex h-full">
      <Sidebar
        onNewGroup={() => setModal("group")}
        onNeedsYou={() => setModal("needs")}
        onPhone={() => setPhone(!phone)}
      />
      {view === "chat" && <ChatView />}
      {view === "audit" && <AuditView />}
      {view === "tools" && <ToolsView />}
      {modal === "group" && <NewGroup onClose={() => setModal(null)} />}
      {modal === "needs" && <NeedsYouPanel onClose={() => setModal(null)} />}
      {phone && <CustomerPhone onClose={() => setPhone(false)} />}
    </div>
  );
}
