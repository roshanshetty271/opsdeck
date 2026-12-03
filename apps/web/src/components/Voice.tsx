import type { Message } from "@opsdeck/shared";
import { Keyboard, Mic, MicOff, Phone, PhoneOff, Voicemail } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { cx } from "../lib/format";
import { useStore } from "../lib/store";

/*
 * Voice in v0.1 runs in the browser (decision 25): its speech recognition turns the caller's
 * words into text and speech synthesis reads the agent's replies. The server only sees text, so
 * typing works everywhere, including browsers without speech recognition.
 */

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult:
    | ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

const Recognizer = (): RecognitionCtor | null => {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
export const canListen = () => typeof window !== "undefined" && !!Recognizer();
export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;

/** Listen for one utterance. Resolves with the words, or null if nothing was heard. */
function useListener() {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  useEffect(() => () => rec.current?.abort(), []);
  const listen = () =>
    new Promise<string | null>((resolve) => {
      const Ctor = Recognizer();
      if (!Ctor) return resolve(null);
      rec.current?.abort();
      const r = new Ctor();
      r.lang = navigator.language || "en-US";
      r.interimResults = false;
      r.continuous = false;
      let heard: string | null = null;
      r.onresult = (e) => {
        heard = Array.from(e.results)
          .map((x) => x[0]?.transcript ?? "")
          .join(" ")
          .trim();
      };
      r.onerror = () => undefined;
      r.onend = () => {
        setListening(false);
        resolve(heard || null);
      };
      rec.current = r;
      setListening(true);
      r.start();
    });
  const stop = () => rec.current?.stop();
  return { listening, listen, stop };
}

/**
 * Lines being spoken. Chrome can garbage-collect an utterance mid-sentence (the voice stops after
 * a word or two and `onend` never fires), so each one is held here until it finishes.
 */
const talking = new Set<SpeechSynthesisUtterance>();

/** Say a line out loud. Resolves when it's done (or at once if the browser can't speak). */
export function speak(text: string) {
  return new Promise<void>((resolve) => {
    // Automated browsers (tests, demos driven by a script) stay silent.
    if (!canSpeak() || navigator.webdriver) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.04;
    const done = () => {
      talking.delete(u);
      resolve();
    };
    u.onend = done;
    u.onerror = done;
    talking.add(u);
    window.speechSynthesis.speak(u);
  });
}

/** Resolves once the browser has stopped talking, so the microphone doesn't hear the agent. */
const quiet = () =>
  new Promise<void>((resolve) => {
    const check = () =>
      canSpeak() && (window.speechSynthesis.speaking || window.speechSynthesis.pending)
        ? setTimeout(check, 150)
        : setTimeout(resolve, 250);
    check();
  });
const hush = () => canSpeak() && window.speechSynthesis.cancel();

// --- The customer's side of a call ----------------------------------------------------------

type CallState = "idle" | "connecting" | "live" | "busy" | "voicemail" | "sent" | "ended";
interface Line {
  who: string;
  text: string;
}

const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

export function PhoneCall({ customer }: { customer: { name: string; phone: string } }) {
  const tick = useStore((s) => s.lastSeq);
  const agency = useStore((s) => s.vertical.name);
  const [state, setState] = useState<CallState>("idle");
  const [callId, setCallId] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [busyMessage, setBusyMessage] = useState("");
  const [typed, setTyped] = useState("");
  const [typing, setTyping] = useState(!canListen());
  const [handsFree, setHandsFree] = useState(canListen());
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");
  const spokenCount = useRef(0);
  const speaking = useRef(Promise.resolve());
  const { listening, listen, stop } = useListener();
  const listeningRef = useRef(listening);
  listeningRef.current = listening;
  const stateRef = useRef(state);
  stateRef.current = state;

  // A different customer picked on the phone: start over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the caller changes
  useEffect(() => {
    hush();
    setState("idle");
    setCallId(null);
    setLines([]);
    spokenCount.current = 0;
  }, [customer.phone]);

  useEffect(() => {
    if (state !== "live") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state]);

  const say = async (text: string) => {
    if (!callId || !text.trim()) return;
    setError("");
    try {
      await api(`/calls/${callId}/say`, { body: { text } });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const talk = async () => {
    if (listening) return stop();
    const words = await listen();
    if (words) await say(words);
  };

  // The transcript follows the server; Phone's new lines are read out in order, and in hands-free
  // mode the microphone opens again once Phone stops talking.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refetch on every server event
  useEffect(() => {
    if (!callId) return;
    void api<{ transcript: Line[]; hungUp: boolean }>(`/calls/${callId}`).then((c) => {
      setLines(c.transcript);
      const fresh = c.transcript.slice(spokenCount.current).filter((l) => l.who !== customer.name);
      spokenCount.current = c.transcript.length;
      for (const l of fresh)
        speaking.current = speaking.current.then(() =>
          stateRef.current === "live" ? speak(l.text) : undefined,
        );
      if (fresh.length && handsFree && canListen() && !navigator.webdriver)
        void speaking.current.then(quiet).then(() => {
          if (stateRef.current === "live" && !listeningRef.current) void talk();
        });
    });
  }, [callId, tick]);

  const dial = async () => {
    setError("");
    setLines([]);
    spokenCount.current = 0;
    setState("connecting");
    try {
      const r = await api<{ busy: boolean; message?: string; callId?: string }>("/demo/customer/call", {
        body: { from: customer.phone },
      });
      if (r.busy) {
        setBusyMessage(r.message ?? "All lines are busy.");
        setState("busy");
        void speak(r.message ?? "");
        return;
      }
      setCallId(r.callId!);
      setStarted(Date.now());
      setNow(Date.now());
      setState("live");
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  };

  const hangUp = async () => {
    hush();
    stop();
    setState("ended");
    if (callId) await api(`/calls/${callId}/hangup`, { method: "POST" }).catch(() => undefined);
  };

  const leaveVoicemail = async () => {
    if (!typed.trim()) return;
    await api("/calls/voicemail", { body: { from: customer.phone, body: typed } });
    setTyped("");
    setState("sent");
  };

  if (state === "idle" || state === "ended" || state === "sent")
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="text-[12px] text-faint">
          {state === "ended" ? "Call ended" : state === "sent" ? "Voicemail sent" : `Call ${agency}`}
        </div>
        <button
          type="button"
          onClick={() => void dial()}
          className="grid h-16 w-16 place-items-center rounded-full bg-[#34c759] text-white shadow-raised hover:brightness-105 active:scale-95"
          aria-label={`Call the agency as ${customer.name}`}
        >
          <Phone size={26} />
        </button>
        <p className="max-w-[220px] text-[11.5px] text-muted leading-snug">
          {canListen()
            ? "Talk to the Phone agent out loud. Allow the microphone when the browser asks."
            : "This browser can't recognize speech, so you'll type what you'd say. Replies are read out."}
        </p>
        {error && <p className="text-[11.5px] text-red-600">{error}</p>}
      </div>
    );

  if (state === "busy" || state === "voicemail")
    return (
      <div className="flex h-full flex-col gap-3 px-4 pt-6">
        <div className="flex items-center gap-2 text-[12.5px] text-ink-soft">
          <Voicemail size={16} className="shrink-0 text-orange-500" />
          {busyMessage}
        </div>
        <textarea
          rows={5}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Your message"
          aria-label="Voicemail message"
          className="w-full resize-none rounded-xl bg-stone-100 px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-[#0a84ff]/50"
        />
        <div className="flex gap-2">
          {canListen() && (
            <button
              type="button"
              onClick={() => void listen().then((w) => w && setTyped((t) => `${t ? `${t} ` : ""}${w}`))}
              className={cx(
                "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px]",
                listening ? "bg-red-500 text-white" : "bg-stone-100 text-ink",
              )}
            >
              <Mic size={13} />
              {listening ? "Listening…" : "Speak"}
            </button>
          )}
          <button
            type="button"
            onClick={() => void leaveVoicemail()}
            disabled={!typed.trim()}
            className="ml-auto rounded-full bg-[#0a84ff] px-3.5 py-1.5 font-medium text-[12px] text-white disabled:bg-stone-200 disabled:text-stone-400"
          >
            Leave voicemail
          </button>
        </div>
        <button
          type="button"
          onClick={() => setState("idle")}
          className="text-[12px] text-muted hover:text-ink"
        >
          Hang up
        </button>
      </div>
    );

  const secs = Math.max(0, Math.round((now - started) / 1000));
  return (
    <div className="flex h-full flex-col bg-gradient-to-b from-stone-800 to-stone-950 text-white">
      <div className="px-4 pt-4 pb-3 text-center">
        <div className="font-medium text-[15px]">{agency}</div>
        <div className="tnum text-[12px] text-white/60">
          {state === "connecting" ? "Calling…" : listening ? "Listening…" : clock(secs)}
        </div>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-3" aria-live="polite">
        {lines.map((l, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: the transcript only grows
            key={i}
            className={cx("flex", l.who === customer.name ? "justify-end" : "justify-start")}
          >
            <div
              className={cx(
                "max-w-[82%] rounded-2xl px-3 py-1.5 text-[12.5px] leading-snug",
                l.who === customer.name ? "bg-white/15" : "bg-white text-ink",
              )}
            >
              {l.text}
            </div>
          </div>
        ))}
        {state === "live" && !lines.length && (
          <div className="pt-10 text-center text-[12px] text-white/50">
            Connecting you to the Phone agent…
          </div>
        )}
      </div>
      {error && <div className="px-4 pb-1 text-[11px] text-red-300">{error}</div>}
      {typing && (
        <form
          className="flex gap-1.5 px-3 pb-2"
          onSubmit={(e) => {
            e.preventDefault();
            const t = typed;
            setTyped("");
            void say(t);
          }}
        >
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Say something…"
            aria-label="What you say on the call"
            className="min-w-0 flex-1 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] text-white outline-none placeholder:text-white/40 focus:ring-2 focus:ring-white/30"
          />
        </form>
      )}
      <div className="flex items-center justify-center gap-5 px-4 pt-1 pb-7">
        {canListen() && (
          <button
            type="button"
            onClick={() => void talk()}
            className={cx(
              "grid h-12 w-12 place-items-center rounded-full",
              listening ? "bg-white text-ink" : "bg-white/15 text-white hover:bg-white/25",
            )}
            aria-label={listening ? "Stop listening" : "Talk"}
          >
            {listening ? <Mic size={20} /> : <MicOff size={20} />}
          </button>
        )}
        <button
          type="button"
          onClick={() => void hangUp()}
          className="grid h-14 w-14 place-items-center rounded-full bg-[#ff3b30] text-white hover:brightness-105 active:scale-95"
          aria-label="Hang up"
        >
          <PhoneOff size={22} />
        </button>
        <button
          type="button"
          onClick={() => setTyping((t) => !t)}
          className={cx(
            "grid h-12 w-12 place-items-center rounded-full",
            typing ? "bg-white text-ink" : "bg-white/15 text-white hover:bg-white/25",
          )}
          aria-label="Type instead"
        >
          <Keyboard size={20} />
        </button>
      </div>
      {canListen() && (
        <label className="-mt-5 mb-3 flex items-center justify-center gap-1.5 text-[10.5px] text-white/50">
          <input type="checkbox" checked={handsFree} onChange={(e) => setHandsFree(e.target.checked)} />
          Hands-free
        </label>
      )}
    </div>
  );
}

// --- Voice chat with an agent in its own chat -------------------------------------------------

/** Chats where staff are talking to the agent by voice: its replies there are read out. */
const voiceChats = new Set<string>();

/** Dictate into the composer. A message sent after dictating turns on spoken replies. */
export function MicButton({ chatId, onText }: { chatId: string; onText: (words: string) => void }) {
  const { listening, listen, stop } = useListener();
  if (!canListen()) return null;
  return (
    <button
      type="button"
      onClick={() => {
        if (listening) return stop();
        void listen().then((w) => {
          if (!w) return;
          voiceChats.add(chatId);
          onText(w);
        });
      }}
      className={cx(
        "mb-0.5 grid h-8 w-8 place-items-center rounded-lg",
        listening ? "bg-red-500 text-white" : "text-faint hover:bg-sunken hover:text-ink",
      )}
      aria-label={listening ? "Stop dictating" : "Talk to this agent"}
      title="Talk to this agent: your words are typed for you, and its replies are read out"
    >
      <Mic size={16} />
    </button>
  );
}

/** Read out an agent's new replies in a chat where staff spoke to it. */
export function useSpokenReplies(chatId: string, list: Message[] | undefined) {
  // How many of this chat's messages were already there; only later ones are read out.
  const seen = useRef<{ chatId: string; n: number } | null>(null);
  useEffect(() => {
    if (!list) return;
    const before = seen.current?.chatId === chatId ? seen.current.n : list.length;
    seen.current = { chatId, n: list.length };
    if (!voiceChats.has(chatId)) return;
    for (const m of list.slice(before)) {
      if (m.author.kind !== "agent" || m.folded) continue;
      const text = m.parts
        .filter((p) => p.type === "text")
        .map((p) => (p as { text: string }).text)
        .join(" ");
      if (text) void speak(text);
    }
  }, [chatId, list]);
}
