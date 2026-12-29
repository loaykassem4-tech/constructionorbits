"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Info,
  Languages,
  Loader2,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { useLanguage } from "@/components/LanguageProvider";
import {
  COPILOT_COPY,
  getCopilotQuickPrompts,
  MAX_ASSISTANT_QUESTION_LENGTH,
} from "@/lib/assistant-prompts";
import type { UserRole } from "@/lib/permissions";
import { WHATSAPP_URL } from "@/lib/whatsapp";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

export function FloatingAssistantAndWhatsApp(props: {
  userId: string;
  userRole: UserRole;
  canUseAssistant: boolean;
  isConfigured: boolean;
}) {
  return (
    <FloatingAssistantAndWhatsAppInner
      key={`${props.userId}:${props.canUseAssistant ? "1" : "0"}`}
      {...props}
    />
  );
}

function FloatingAssistantAndWhatsAppInner({
  userRole,
  canUseAssistant,
  isConfigured,
}: {
  userId: string;
  userRole: UserRole;
  canUseAssistant: boolean;
  isConfigured: boolean;
}) {
  const { locale, isRtl, toggleLocale: toggleGlobalLocale } = useLanguage();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(
    null
  );

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const messageCounterRef = useRef(0);
  const inFlightRef = useRef(false);

  const quickPrompts = getCopilotQuickPrompts(userRole, locale, canUseAssistant);

  const scrollToBottom = useCallback(() => {
    setTimeout(() => {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }, 40);
  }, []);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  useEffect(() => {
    if (open && canUseAssistant && isConfigured) {
      inputRef.current?.focus();
    }
  }, [open, canUseAssistant, isConfigured]);

  const sendQuestion = useCallback(
    async (rawQuestion: string, options?: { isRetry?: boolean }) => {
      const question = rawQuestion.trim();
      if (
        !question ||
        !canUseAssistant ||
        !isConfigured ||
        loading ||
        inFlightRef.current
      ) {
        return;
      }

      if (question.length > MAX_ASSISTANT_QUESTION_LENGTH) {
        setError(COPILOT_COPY.errTooLong[locale]);
        setLastFailedQuestion(null);
        return;
      }

      inFlightRef.current = true;
      setError(null);
      setLastFailedQuestion(null);

      if (!options?.isRetry) {
        messageCounterRef.current += 1;
        const userMessage: ChatMessage = {
          id: `copilot-user-${messageCounterRef.current}`,
          role: "user",
          content: question,
        };
        setMessages((prev) => [...prev, userMessage]);
        setInput("");
      }

      setLoading(true);
      scrollToBottom();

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
          id: `copilot-assistant-${messageCounterRef.current}`,
          role: "assistant",
          content: data.answer,
        };
        setMessages((prev) => [...prev, assistantMessage]);
        scrollToBottom();
      } catch {
        setError(COPILOT_COPY.errNetwork[locale]);
        setLastFailedQuestion(question);
      } finally {
        setLoading(false);
        inFlightRef.current = false;
      }
    },
    [canUseAssistant, isConfigured, loading, locale, scrollToBottom]
  );

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  const handleNewChat = () => {
    if (loading) return;
    setMessages([]);
    setInput("");
    setError(null);
    setLastFailedQuestion(null);
    inputRef.current?.focus();
  };

  const handleRetry = () => {
    if (!lastFailedQuestion || loading) return;
    void sendQuestion(lastFailedQuestion, { isRetry: true });
  };

  const toggleLocale = () => {
    toggleGlobalLocale();
    setError(null);
  };

  return (
    <div className="print:hidden">
      {/* Copilot Chat Panel — rendered ONLY for authorized roles */}
      {canUseAssistant && open ? (
        <div
          role="dialog"
          aria-modal="false"
          dir={isRtl ? "rtl" : "ltr"}
          aria-label={COPILOT_COPY.title[locale]}
          className="fixed inset-2 z-50 flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-2xl sm:inset-auto sm:bottom-24 sm:end-5 sm:h-[580px] sm:max-h-[calc(100vh-8rem)] sm:w-[420px]"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-border bg-sidebar px-4 py-3.5 text-sidebar-foreground">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/30 dark:bg-accent/20 dark:text-accent dark:ring-accent/30">
                <Bot className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="truncate text-sm font-bold text-sidebar-foreground">
                    {COPILOT_COPY.title[locale]}
                  </h2>
                  <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900 ring-1 ring-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:ring-emerald-400/30">
                    {COPILOT_COPY.badge[locale]}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {COPILOT_COPY.subtitle[locale]}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={toggleLocale}
                aria-label={locale === "ar" ? "Switch to English" : "التبديل إلى العربية"}
                title={locale === "ar" ? "Switch to English" : "التبديل إلى العربية"}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2 py-1 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted"
              >
                <Languages className="h-3 w-3 text-primary dark:text-accent" />
                <span>{COPILOT_COPY.langToggleLabel[locale]}</span>
              </button>
              <button
                type="button"
                onClick={handleNewChat}
                disabled={loading || (messages.length === 0 && !error)}
                aria-label={COPILOT_COPY.newChat[locale]}
                title={COPILOT_COPY.newChat[locale]}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={COPILOT_COPY.closeLabel[locale]}
                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Unconfigured Notice */}
          {!isConfigured ? (
            <div
              role="status"
              className="flex items-start gap-2.5 border-b border-amber-300/60 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div>
                <p className="font-semibold">
                  {COPILOT_COPY.unconfiguredTitle[locale]}
                </p>
                <p className="mt-0.5 opacity-90">
                  {COPILOT_COPY.unconfiguredDesc[locale]}
                </p>
              </div>
            </div>
          ) : null}

          {/* Messages Area */}
          <div className="flex-1 space-y-3.5 overflow-y-auto bg-card p-4">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center py-4 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30">
                  <Bot className="h-6 w-6" />
                </div>
                <h3 className="mt-3 text-base font-bold text-foreground">
                  {COPILOT_COPY.emptyHeading[locale]}
                </h3>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
                  {COPILOT_COPY.emptyDesc[locale]}
                </p>

                {quickPrompts.length > 0 ? (
                  <div className="mt-5 w-full space-y-2">
                    <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-muted-foreground">
                      <Sparkles className="h-3.5 w-3.5 text-primary dark:text-accent" />
                      <span>{COPILOT_COPY.quickPromptsLabel[locale]}</span>
                    </p>
                    <div className="flex flex-col gap-2">
                      {quickPrompts.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          disabled={loading || !isConfigured}
                          onClick={() => void sendQuestion(prompt)}
                          className={`w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 dark:hover:border-accent/50 ${
                            isRtl ? "text-right" : "text-left"
                          }`}
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                {messages.map((msg) => (
                  <div key={msg.id} className="flex items-start gap-2.5">
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        msg.role === "user"
                          ? "bg-primary text-primary-foreground"
                          : "bg-primary/10 text-primary ring-1 ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30"
                      }`}
                    >
                      {msg.role === "user" ? (
                        <User className="h-3.5 w-3.5" />
                      ) : (
                        <Bot className="h-3.5 w-3.5" />
                      )}
                    </div>
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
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

                {loading ? (
                  <div className="flex items-start gap-2.5">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30">
                      <Bot className="h-3.5 w-3.5" />
                    </div>
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-border bg-background px-3.5 py-2.5 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary dark:text-accent" />
                      <span>{COPILOT_COPY.thinking[locale]}</span>
                    </div>
                  </div>
                ) : null}

                <div ref={bottomRef} />
              </>
            )}
          </div>

          {/* Error Banner with Retry */}
          {error ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 border-t border-red-300/60 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
            >
              <div className="flex min-w-0 items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                <span className="break-words">{error}</span>
              </div>
              {lastFailedQuestion ? (
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={loading}
                  aria-label={COPILOT_COPY.retry[locale]}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-red-300/70 bg-card px-2.5 py-1 text-[11px] font-semibold text-danger transition-colors hover:bg-muted disabled:opacity-50 dark:border-red-400/40"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{COPILOT_COPY.retry[locale]}</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Quick Prompts Bar when conversation is active */}
          {messages.length > 0 && isConfigured && quickPrompts.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 border-t border-border bg-muted/40 px-3 py-2">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={loading}
                  onClick={() => void sendQuestion(prompt)}
                  className="rounded-lg border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          ) : null}

          {/* Composer */}
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 border-t border-border bg-card p-3"
          >
            <input
              ref={inputRef}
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
              aria-label={COPILOT_COPY.placeholder[locale]}
              className="flex-1 rounded-xl border border-border bg-background px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={loading || !isConfigured || !input.trim()}
              aria-label={COPILOT_COPY.sendLabel[locale]}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </button>
          </form>
        </div>
      ) : null}

      {/* Floating Action Buttons Stack (Bottom-End: left in RTL, right in LTR) */}
      <div className="fixed bottom-4 end-4 z-40 flex flex-col items-center gap-3 sm:bottom-5 sm:end-5">
        {/* Hide Copilot FAB completely for unauthorized roles (site_engineer, procurement, etc.) */}
        {canUseAssistant ? (
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-label={
              open
                ? COPILOT_COPY.closeFabLabel[locale]
                : COPILOT_COPY.openFabLabel[locale]
            }
            aria-expanded={open}
            title={COPILOT_COPY.title[locale]}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-2 ring-accent/35 transition-all hover:scale-105 hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            {open ? <X className="h-5 w-5" /> : <Bot className="h-6 w-6" />}
          </button>
        ) : null}

        {/* Floating green WhatsApp button remains visible for ALL roles */}
        <a
          href={WHATSAPP_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={COPILOT_COPY.whatsappLabel[locale]}
          title={COPILOT_COPY.whatsappLabel[locale]}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg ring-2 ring-emerald-400/35 transition-all hover:scale-105 hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <MessageCircle className="h-6 w-6" />
        </a>
      </div>
    </div>
  );
}
