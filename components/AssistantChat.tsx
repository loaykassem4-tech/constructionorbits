"use client";

import { useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Info,
  Languages,
  Loader2,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  User,
} from "lucide-react";
import {
  COPILOT_COPY,
  getCopilotQuickPrompts,
  MAX_ASSISTANT_QUESTION_LENGTH,
} from "@/lib/assistant-prompts";
import type { Locale } from "@/lib/i18n";
import type { UserRole } from "@/lib/permissions";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

export function AssistantChat(props: {
  userId?: string;
  userRole?: UserRole;
  isConfigured: boolean;
}) {
  return (
    <AssistantChatInner
      key={props.userId ?? "anonymous"}
      {...props}
    />
  );
}

function AssistantChatInner({
  userRole = "admin",
  isConfigured,
}: {
  userId?: string;
  userRole?: UserRole;
  isConfigured: boolean;
}) {
  const [locale, setLocale] = useState<Locale>("ar");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(
    null
  );
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messageCounterRef = useRef(0);

  const isRtl = locale === "ar";
  const quickPrompts = getCopilotQuickPrompts(userRole, locale, true);

  const sendQuestion = async (
    rawQuestion: string,
    options?: { isRetry?: boolean }
  ) => {
    const question = rawQuestion.trim();
    if (!question || loading || !isConfigured) return;

    if (question.length > MAX_ASSISTANT_QUESTION_LENGTH) {
      setError(COPILOT_COPY.errTooLong[locale]);
      setLastFailedQuestion(null);
      return;
    }

    setError(null);
    setLastFailedQuestion(null);

    if (!options?.isRetry) {
      messageCounterRef.current += 1;
      const userMessage: ChatMessage = {
        id: `user-${messageCounterRef.current}`,
        role: "user",
        content: question,
      };
      setMessages((prev) => [...prev, userMessage]);
      setInput("");
    }

    setLoading(true);

    setTimeout(() => {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }, 50);

    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, language: locale }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        answer?: unknown;
        error?: string;
      };

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setError(data.error || COPILOT_COPY.errForbidden[locale]);
          if (res.status === 401) {
            setMessages([]);
          }
        } else {
          setError(data.error || COPILOT_COPY.errGeneric[locale]);
          setLastFailedQuestion(question);
        }
        return;
      }

      if (typeof data.answer !== "string" || !data.answer.trim()) {
        setError(COPILOT_COPY.errUnexpected[locale]);
        setLastFailedQuestion(question);
        return;
      }

      messageCounterRef.current += 1;
      const assistantMessage: ChatMessage = {
        id: `assistant-${messageCounterRef.current}`,
        role: "assistant",
        content: data.answer,
      };
      setMessages((prev) => [...prev, assistantMessage]);

      setTimeout(() => {
        bottomRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 50);
    } catch {
      setError(COPILOT_COPY.errNetwork[locale]);
      setLastFailedQuestion(question);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  const handleRetry = () => {
    if (!lastFailedQuestion || loading) return;
    void sendQuestion(lastFailedQuestion, { isRetry: true });
  };

  const handleNewChat = () => {
    if (loading) return;
    setMessages([]);
    setInput("");
    setError(null);
    setLastFailedQuestion(null);
  };

  return (
    <div className="flex flex-col gap-4" dir={isRtl ? "rtl" : "ltr"}>
      {!isConfigured && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <div>
            <p className="font-semibold">
              {COPILOT_COPY.unconfiguredTitle[locale]}
            </p>
            <p className="mt-0.5 opacity-90">
              {COPILOT_COPY.unconfiguredDesc[locale]}
            </p>
          </div>
        </div>
      )}

      {/* Chat Container */}
      <div className="flex min-h-[520px] flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-xs">
        {/* Toolbar */}
        <div className="flex items-center justify-between gap-2 border-b border-border bg-sidebar px-4 py-3 text-sidebar-foreground">
          <div className="flex min-w-0 items-center gap-2">
            <Bot className="h-4 w-4 text-primary dark:text-accent" />
            <span className="truncate text-sm font-bold">
              {COPILOT_COPY.title[locale]}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setLocale((prev) => (prev === "ar" ? "en" : "ar"));
                setError(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
            >
              <Languages className="h-3.5 w-3.5 text-primary dark:text-accent" />
              <span>{COPILOT_COPY.langToggleLabel[locale]}</span>
            </button>
            <button
              type="button"
              onClick={handleNewChat}
              disabled={loading || (messages.length === 0 && !error)}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {COPILOT_COPY.newChat[locale]}
              </span>
            </button>
          </div>
        </div>

        {/* Messages Area */}
        <div className="flex-1 space-y-4 overflow-y-auto bg-card p-5">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30">
                <Bot className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-foreground">
                {COPILOT_COPY.emptyHeading[locale]}
              </h2>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                {COPILOT_COPY.emptyDesc[locale]}
              </p>

              {/* Suggested Role-Specific Questions */}
              {quickPrompts.length > 0 ? (
                <div className="mt-6 w-full max-w-xl">
                  <p className="mb-2.5 flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground">
                    <Sparkles className="h-3.5 w-3.5 text-primary dark:text-accent" />
                    <span>{COPILOT_COPY.quickPromptsLabel[locale]}</span>
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {quickPrompts.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={loading || !isConfigured}
                        onClick={() => void sendQuestion(q)}
                        className={`rounded-xl border border-border bg-background px-3.5 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 ${
                          isRtl ? "text-right" : "text-left"
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              {messages.map((msg) => (
                <div key={msg.id} className="flex items-start gap-3">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                      msg.role === "user"
                        ? "bg-primary text-primary-foreground"
                        : "bg-primary/10 text-primary ring-1 ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30"
                    }`}
                  >
                    {msg.role === "user" ? (
                      <User className="h-4 w-4" />
                    ) : (
                      <Bot className="h-4 w-4" />
                    )}
                  </div>
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      msg.role === "user"
                        ? "bg-primary text-primary-foreground"
                        : "border border-border bg-background text-foreground"
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">
                      {msg.content}
                    </p>
                  </div>
                </div>
              ))}

              {loading && (
                <div className="flex items-start gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div className="inline-flex items-center gap-2 rounded-2xl border border-border bg-background px-4 py-3 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin text-primary dark:text-accent" />
                    <span>{COPILOT_COPY.thinking[locale]}</span>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </>
          )}
        </div>

        {/* Error Banner with Retry */}
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border-t border-red-300/60 bg-red-50 px-5 py-3 dark:border-red-500/30 dark:bg-red-500/10"
          >
            <div className="flex items-center gap-2 text-sm text-red-900 dark:text-red-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-danger" />
              <span>{error}</span>
            </div>
            {lastFailedQuestion ? (
              <button
                type="button"
                onClick={handleRetry}
                disabled={loading}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-red-300/70 bg-card px-2.5 py-1 text-xs font-semibold text-danger transition-colors hover:bg-muted disabled:opacity-50 dark:border-red-400/40"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{COPILOT_COPY.retry[locale]}</span>
              </button>
            ) : null}
          </div>
        )}

        {/* Quick Suggested Chips when conversation already started */}
        {messages.length > 0 && isConfigured && quickPrompts.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-t border-border bg-muted/40 px-4 py-2.5">
            {quickPrompts.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => void sendQuestion(q)}
                className="rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 border-t border-border bg-card p-3.5"
        >
          <input
            type="text"
            value={input}
            maxLength={MAX_ASSISTANT_QUESTION_LENGTH}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading || !isConfigured}
            placeholder={
              isConfigured
                ? COPILOT_COPY.placeholder[locale]
                : COPILOT_COPY.placeholderDisabled[locale]
            }
            className="flex-1 rounded-xl border border-border bg-background px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={loading || !isConfigured || !input.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">
              {COPILOT_COPY.sendText[locale]}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
