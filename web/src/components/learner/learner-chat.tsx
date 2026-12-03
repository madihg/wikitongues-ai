"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { parseAnswerMarks } from "@/lib/arena/answer-marks";
import { looksEnglish } from "@/lib/learner/english";
import { LearnerStreamParser, type LearnerEvent } from "@/lib/learner/stream";
import { PUBLIC_HOW_IT_WORKS_URL } from "@/lib/personas";

/**
 * The learner's chat with the latest Igala model.
 *
 * The model answers in Igala, in English or Igala questions alike. English is
 * an option, never the default: "Show English" under an answer opens the
 * English of that answer, and under a message the learner wrote in Igala it
 * opens the English of their own words. The switch in the header opens the
 * English of every answer as it arrives. Each English is made by a model
 * when it is asked for, and the page says it can be wrong.
 *
 * The conversation is stored under the account, and this browser remembers
 * which one was open, so a reload brings it back.
 */

export const CONVERSATION_KEY = "wt-learner-conversation";
export const ALWAYS_ENGLISH_KEY = "wt-learner-english";

interface ChatMessage {
  /** The stored ID once the server has given one; a local one until then. */
  id: string;
  stored: boolean;
  role: "user" | "assistant";
  content: string;
  /** Still being written. */
  writing?: boolean;
  /** The model started over (its first attempt broke a spelling rule). */
  rewriting?: boolean;
  error?: string | null;
}

type English =
  | { state: "loading" }
  | { state: "shown"; text: string }
  | { state: "hidden"; text: string }
  | { state: "failed"; error: string };

/** Questions to start from. English only: the model supplies the Igala. */
const STARTERS = [
  "How do I greet an elder in the morning?",
  "Teach me three words I can use at the market.",
  "Tell me a proverb about patience.",
];

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
function remember(key: string, value: string | null) {
  try {
    if (value === null) store()?.removeItem(key);
    else store()?.setItem(key, value);
  } catch {
    // Not remembered: the page still works.
  }
}

/** The model's words, with **bold**, *italic* and list stars drawn. */
function AnswerWords({ text }: { text: string }) {
  return (
    <>
      {parseAnswerMarks(text).map((segment, index) => {
        if (segment.strong) {
          return (
            <strong key={index} className="font-semibold">
              {segment.em ? <em>{segment.text}</em> : segment.text}
            </strong>
          );
        }
        if (segment.em) return <em key={index}>{segment.text}</em>;
        return <Fragment key={index}>{segment.text}</Fragment>;
      })}
    </>
  );
}

export function LearnerChat() {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [english, setEnglish] = useState<Record<string, English>>({});
  const [alwaysEnglish, setAlwaysEnglish] = useState(false);
  const [model, setModel] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const alwaysRef = useRef(false);

  // What this browser remembers: the switch, and the open conversation.
  useEffect(() => {
    const always = store()?.getItem(ALWAYS_ENGLISH_KEY) === "1";
    alwaysRef.current = always;
    const remembered = store()?.getItem(CONVERSATION_KEY) ?? null;
    let cancelled = false;
    (async () => {
      if (always) setAlwaysEnglish(true);
      if (remembered) {
        try {
          const res = await fetch(
            `/api/chat?conversationId=${encodeURIComponent(remembered)}`,
          );
          if (res.ok) {
            const data = (await res.json()) as {
              messages?: { id: string; role: string; content: string }[];
            };
            if (!cancelled && Array.isArray(data.messages)) {
              setConversationId(remembered);
              setMessages(
                data.messages
                  .filter((m) => m.role === "user" || m.role === "assistant")
                  .map((m) => ({
                    id: m.id,
                    stored: true,
                    role: m.role as "user" | "assistant",
                    content: m.content,
                  })),
              );
            }
          } else {
            // Gone, or another account's: forget it.
            remember(CONVERSATION_KEY, null);
          }
        } catch {
          // Offline: start empty, keep the memory for the next load.
        }
      }
      if (!cancelled) setRestoring(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, english]);

  // The box grows with what is typed, up to a few lines.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  async function fetchEnglish(messageId: string) {
    setEnglish((prev) => ({ ...prev, [messageId]: { state: "loading" } }));
    try {
      const res = await fetch("/api/learner/english", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId }),
      });
      const data = (await res.json().catch(() => null)) as {
        english?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.english) {
        throw new Error(data?.error || "The English could not be made.");
      }
      setEnglish((prev) => ({
        ...prev,
        [messageId]: { state: "shown", text: data.english! },
      }));
    } catch (e) {
      setEnglish((prev) => ({
        ...prev,
        [messageId]: { state: "failed", error: (e as Error).message },
      }));
    }
  }

  function toggleEnglish(messageId: string) {
    const now = english[messageId];
    if (!now || now.state === "failed") {
      void fetchEnglish(messageId);
    } else if (now.state === "shown") {
      setEnglish((p) => ({
        ...p,
        [messageId]: { state: "hidden", text: now.text },
      }));
    } else if (now.state === "hidden") {
      setEnglish((p) => ({
        ...p,
        [messageId]: { state: "shown", text: now.text },
      }));
    }
  }

  function flipAlways() {
    const next = !alwaysEnglish;
    setAlwaysEnglish(next);
    alwaysRef.current = next;
    remember(ALWAYS_ENGLISH_KEY, next ? "1" : "0");
    if (!next) return;
    // On: open the English of every answer already on the page.
    for (const m of messages) {
      if (m.role !== "assistant" || !m.stored || m.writing) continue;
      const now = english[m.id];
      if (!now || now.state === "failed") void fetchEnglish(m.id);
      else if (now.state === "hidden") {
        setEnglish((p) => ({
          ...p,
          [m.id]: { state: "shown", text: now.text },
        }));
      }
    }
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    const stamp = Date.now();
    const userLocal = `local-user-${stamp}`;
    const answerLocal = `local-answer-${stamp}`;
    setMessages((prev) => [
      ...prev,
      { id: userLocal, stored: false, role: "user", content: message },
      {
        id: answerLocal,
        stored: false,
        role: "assistant",
        content: "",
        writing: true,
      },
    ]);
    setInput("");
    setBusy(true);
    setError(null);

    // The answer's ID changes once, from the local one to the stored one.
    let answerId = answerLocal;
    const patchAnswer = (patch: (m: ChatMessage) => ChatMessage) =>
      setMessages((prev) => prev.map((m) => (m.id === answerId ? patch(m) : m)));
    const dropAnswer = () =>
      setMessages((prev) => prev.filter((m) => m.id !== answerId));

    const apply = (event: LearnerEvent) => {
      if (event.type === "start") {
        setConversationId(event.conversationId);
        remember(CONVERSATION_KEY, event.conversationId);
        setModel(event.model);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === userLocal
              ? { ...m, id: event.userMessageId, stored: true }
              : m,
          ),
        );
      } else if (event.type === "delta") {
        patchAnswer((m) => ({
          ...m,
          content: m.content + event.text,
          rewriting: false,
        }));
      } else if (event.type === "reset") {
        patchAnswer((m) => ({ ...m, content: "", rewriting: true }));
      } else {
        const local = answerId;
        const finalId = event.id ?? local;
        answerId = finalId;
        if (!event.text.trim()) {
          // Nothing was written: the reason goes above the box instead.
          setMessages((prev) => prev.filter((m) => m.id !== local));
          setError(event.error ?? "The model gave no answer. Please try again.");
          return;
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === local
              ? {
                  ...m,
                  id: finalId,
                  stored: event.id !== null,
                  content: event.text,
                  writing: false,
                  rewriting: false,
                  error: event.error,
                }
              : m,
          ),
        );
        if (alwaysRef.current && event.id) void fetchEnglish(event.id);
      }
    };

    try {
      const res = await fetch("/api/learner/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, message }),
      });
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        dropAnswer();
        if (res.status === 404) {
          // The remembered conversation is gone: the next message starts one.
          setConversationId(null);
          remember(CONVERSATION_KEY, null);
        }
        setError(
          data?.error ||
            (res.status === 429
              ? "You are sending messages very quickly. Please wait a moment."
              : "Something went wrong. Please send your message again."),
        );
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = new LearnerStreamParser();
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        const events = done
          ? parser.flush()
          : parser.push(decoder.decode(value, { stream: true }));
        for (const event of events) {
          if (event.type === "done") finished = true;
          apply(event);
        }
        if (done) break;
      }
      if (!finished) {
        // The connection closed before the answer did. Keep what arrived.
        patchAnswer((m) => ({
          ...m,
          writing: false,
          rewriting: false,
          error: m.content
            ? "The connection closed before the answer was finished."
            : null,
        }));
        setMessages((prev) =>
          prev.filter((m) => m.id !== answerId || m.content.trim()),
        );
      }
    } catch {
      patchAnswer((m) => ({ ...m, writing: false, rewriting: false }));
      setMessages((prev) =>
        prev.filter((m) => m.id !== answerId || m.content.trim()),
      );
      setError("The message could not be sent. Please check your connection.");
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  function newChat() {
    if (busy) return;
    setConversationId(null);
    remember(CONVERSATION_KEY, null);
    setMessages([]);
    setEnglish({});
    setError(null);
    inputRef.current?.focus();
  }

  const empty = messages.length === 0;

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col">
      {/* What this is, and the two controls. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <h1 className="text-base font-semibold text-text-primary">
            Talk with the Igala model
          </h1>
          <p className="text-xs text-text-tertiary">
            Write in English or in Igala. It answers in Igala.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={alwaysEnglish}
            onClick={flipAlways}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 text-sm text-text-secondary hover:bg-surface-sunken sm:min-h-9"
          >
            <span
              aria-hidden="true"
              className={`relative inline-block h-5 w-9 shrink-0 rounded-full transition-colors ${
                alwaysEnglish ? "bg-accent" : "bg-border-strong"
              }`}
            >
              <span
                className={`absolute top-0.5 h-4 w-4 rounded-full bg-surface transition-[left] ${
                  alwaysEnglish ? "left-[1.125rem]" : "left-0.5"
                }`}
              />
            </span>
            Always show English
          </button>
          <button
            type="button"
            onClick={newChat}
            disabled={busy || empty}
            className="min-h-11 cursor-pointer rounded-md bg-surface-sunken px-3 text-sm font-medium text-text-secondary hover:bg-border disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
          >
            New chat
          </button>
        </div>
      </div>

      {/* The conversation. */}
      <div
        className="flex-1 overflow-y-auto px-4 py-5 sm:px-6"
        aria-live="polite"
      >
        {restoring ? (
          <p className="text-sm text-text-tertiary">Loading…</p>
        ) : empty ? (
          <div className="flex min-h-full flex-col justify-center py-6">
            <p className="font-mono text-xs uppercase tracking-widest text-accent-text">
              Wikitongues AI · Igala pilot
            </p>
            <h2 className="mt-3 text-balance font-display text-3xl font-medium leading-tight text-text-primary sm:text-4xl">
              Practice Igala with the model the speakers are teaching
            </h2>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-text-secondary">
              Igala is a tonal language of Kogi State, Nigeria, spoken by about
              two million people. Ask a question in English, or write to the
              model in Igala. It always answers in Igala, and you can open the
              English of any answer when you need it.
            </p>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-text-tertiary">
              This is an early model and it makes mistakes. Fluent speakers
              correct it every week, which is how it learns.{" "}
              <a
                href={PUBLIC_HOW_IT_WORKS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent-text underline underline-offset-2"
              >
                About the project
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </p>
            <p className="mt-8 text-sm font-medium text-text-primary">
              Start with one of these
            </p>
            <ul className="mt-3 flex flex-col gap-2">
              {STARTERS.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => void send(s)}
                    disabled={busy}
                    className="min-h-11 w-full cursor-pointer rounded-lg border border-border bg-surface px-4 py-2.5 text-left text-sm text-text-primary transition-colors hover:border-accent hover:bg-surface-sunken disabled:opacity-50 sm:w-auto"
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ol className="space-y-5">
            {messages.map((m) => {
              const mine = m.role === "user";
              const en = english[m.id];
              // English is offered under every answer, and under a message
              // of the learner's own only when it is not English already.
              const offer =
                m.stored && !m.writing && (!mine || !looksEnglish(m.content));
              return (
                <li
                  key={m.id}
                  className={`flex flex-col ${mine ? "items-end" : "items-start"}`}
                >
                  <span className="mb-1 text-xs text-text-tertiary">
                    {mine ? "You" : "Igala model"}
                  </span>
                  <div
                    className={`max-w-[92%] rounded-2xl px-4 py-3 sm:max-w-[85%] ${
                      mine
                        ? "bg-accent text-accent-contrast"
                        : "bg-surface-sunken text-text-primary"
                    }`}
                  >
                    {m.content ? (
                      <p
                        lang={mine ? undefined : "ig"}
                        className={`whitespace-pre-wrap ${
                          mine ? "text-base" : "text-lg"
                        }`}
                      >
                        {mine ? m.content : <AnswerWords text={m.content} />}
                      </p>
                    ) : (
                      <p className="text-sm text-text-tertiary">
                        {m.rewriting
                          ? "Checking its spelling and writing again…"
                          : "Writing…"}
                      </p>
                    )}
                    {m.error && (
                      <p className="mt-2 text-xs text-danger">{m.error}</p>
                    )}
                  </div>

                  {offer && (
                    <div
                      className={`mt-1 flex max-w-[92%] flex-col sm:max-w-[85%] ${
                        mine ? "items-end" : "items-start"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleEnglish(m.id)}
                        disabled={en?.state === "loading"}
                        aria-expanded={en?.state === "shown"}
                        className="min-h-9 cursor-pointer rounded-md px-1 text-sm font-medium text-accent-text underline-offset-2 hover:underline disabled:cursor-wait disabled:opacity-70"
                      >
                        {en?.state === "loading"
                          ? "Making the English…"
                          : en?.state === "shown"
                            ? "Hide English"
                            : en?.state === "failed"
                              ? "Try the English again"
                              : mine
                                ? "Show English of my message"
                                : "Show English"}
                      </button>
                      {en?.state === "shown" && (
                        <div className="mt-1 rounded-xl border border-border bg-surface px-4 py-3">
                          <p className="whitespace-pre-wrap text-base leading-relaxed text-text-primary">
                            {en.text}
                          </p>
                          <p className="mt-2 text-xs text-text-tertiary">
                            English made by the model. It can be wrong.
                          </p>
                        </div>
                      )}
                      {en?.state === "failed" && (
                        <p className="mt-1 text-xs text-danger">{en.error}</p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <div
          role="alert"
          className="mx-4 mb-2 rounded-md bg-danger-subtle px-4 py-2 text-sm text-danger sm:mx-6"
        >
          {error}
        </div>
      )}

      {/* The box. Spelling help is off: it rewrites Igala into English. */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        className="border-t border-border px-4 py-3 sm:px-6"
      >
        <div className="flex items-end gap-2">
          <label htmlFor="learner-message" className="sr-only">
            Your message
          </label>
          <textarea
            id="learner-message"
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(input);
              }
            }}
            placeholder="Write in English or in Igala"
            rows={1}
            maxLength={2000}
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            className="igala min-h-11 flex-1 resize-none rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-base text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="min-h-11 cursor-pointer rounded-xl bg-accent px-5 text-sm font-medium text-accent-contrast transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Sending…" : "Send"}
          </button>
        </div>
        <p className="mt-2 text-xs text-text-tertiary">
          {model
            ? `Answers come from ${model}, our latest Igala model.`
            : "Answers come from our latest Igala model."}{" "}
          Your conversation is saved to your account.
        </p>
      </form>
    </div>
  );
}
