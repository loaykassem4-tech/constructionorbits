"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Info,
  Loader2,
  Lock,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  User,
  X,
} from "lucide-react";
import type { UserRole } from "@/lib/permissions";
import { WHATSAPP_URL } from "@/lib/whatsapp";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

/**
 * Quick prompts strictly aligned with what /api/assistant actually reads
 * from Supabase under the caller's RLS session (rls_recent_logs: status,
 * labor_count, notes, log_date).
 */
function getQuickPromptsForRole(
  role: UserRole,
  canUseAssistant: boolean
): readonly string[] {
  if (!canUseAssistant) {
    return [];
  }

  if (role === "admin" || role === "pm" || role === "tech_office") {
    return [
      "لخّص اليوميات المعلقة",
      "ملخص المعوقات الميدانية الأخيرة",
      "كم عدد العمال في آخر يومية؟",
    ];
  }

  return [];
}

export function FloatingAssistantAndWhatsApp({
  userRole,
  canUseAssistant,
  isConfigured,
}: {
  userRole: UserRole;
  canUseAssistant: boolean;
  isConfigured: boolean;
}) {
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

  const quickPrompts = getQuickPromptsForRole(userRole, canUseAssistant);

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
          body: JSON.stringify({ question }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          answer?: unknown;
          error?: string;
        };

        if (!res.ok) {
          if (res.status === 403) {
            setError(
              data.error || "لا تملك صلاحية استخدام المساعد التنفيذي."
            );
          } else {
            setError(
              data.error ||
                "تعذر الحصول على إجابة من المساعد الذكي. يرجى المحاولة مرة أخرى."
            );
            setLastFailedQuestion(question);
          }
          return;
        }

        if (typeof data.answer !== "string" || !data.answer.trim()) {
          setError("تم استلام استجابة غير متوقعة من المساعد الذكي.");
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
        setError("تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
        setLastFailedQuestion(question);
      } finally {
        setLoading(false);
        inFlightRef.current = false;
      }
    },
    [canUseAssistant, isConfigured, loading, scrollToBottom]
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

  return (
    <div className="print:hidden">
      {/* Copilot Chat Panel */}
      {open ? (
        <div
          role="dialog"
          aria-modal="false"
          aria-label="مساعد كونستراكشن أوربتس"
          className="fixed inset-2 z-50 flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-2xl sm:inset-auto sm:bottom-24 sm:left-5 sm:h-[580px] sm:max-h-[calc(100vh-8rem)] sm:w-[410px]"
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
                    مساعد كونستراكشن أوربتس
                  </h2>
                  <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900 ring-1 ring-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:ring-emerald-400/30">
                    المساعد التنفيذي
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  قراءة فقط • ضمن صلاحياتك الحالية
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {canUseAssistant ? (
                <button
                  type="button"
                  onClick={handleNewChat}
                  disabled={loading || (messages.length === 0 && !error)}
                  aria-label="محادثة جديدة"
                  title="محادثة جديدة"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">محادثة جديدة</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="إغلاق نافذة المساعد"
                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Body */}
          {!canUseAssistant ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500 ring-1 ring-slate-200">
                <Lock className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">
                لا تملك صلاحية استخدام المساعد التنفيذي
              </h3>
              <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-slate-600">
                المساعد التنفيذي داخل لوحة القيادة متاح حالياً لأدوار الإدارة
                ومدير المشروع والمكتب الفني فقط. يمكنك التواصل أو رفع يومية
                الموقع عبر زر واتساب بالأسفل.
              </p>
              <a
                href={WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-5 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700"
              >
                <MessageCircle className="h-4 w-4" />
                <span>مساعدة أو رفع يومية عبر واتساب</span>
              </a>
            </div>
          ) : (
            <>
              {!isConfigured ? (
                <div
                  role="status"
                  className="flex items-start gap-2.5 border-b border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950"
                >
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <p className="font-semibold">المساعد التنفيذي قيد التجهيز</p>
                    <p className="mt-0.5 text-amber-900">
                      لم يتم تفعيل رابط المساعد على الخادم بعد.
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Messages Area */}
              <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
                {messages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center py-4 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-50 text-sky-600 ring-1 ring-sky-200/80">
                      <Bot className="h-6 w-6" />
                    </div>
                    <h3 className="mt-3 text-base font-bold text-slate-900">
                      كيف يمكنني مساعدتك اليوم؟
                    </h3>
                    <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">
                      استعلم عن يوميات الموقع المعلقة، المعوقات الميدانية، أو
                      أعداد العمالة ضمن صلاحياتك.
                    </p>

                    {quickPrompts.length > 0 ? (
                      <div className="mt-5 w-full space-y-2">
                        <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-500">
                          <Sparkles className="h-3.5 w-3.5 text-sky-600" />
                          <span>أسئلة سريعة</span>
                        </p>
                        <div className="flex flex-col gap-2">
                          {quickPrompts.map((prompt) => (
                            <button
                              key={prompt}
                              type="button"
                              disabled={loading || !isConfigured}
                              onClick={() => void sendQuestion(prompt)}
                              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-right text-xs font-medium text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-50/60 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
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
                              ? "bg-slate-900 text-white"
                              : "bg-sky-50 text-sky-700 ring-1 ring-sky-200/70"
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
                              ? "bg-slate-900 text-white"
                              : "border border-slate-200 bg-slate-50 text-slate-800"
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
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700 ring-1 ring-sky-200/70">
                          <Bot className="h-3.5 w-3.5" />
                        </div>
                        <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600" />
                          <span>جارٍ تحليل البيانات وصياغة الإجابة...</span>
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
                  className="flex items-center justify-between gap-2 border-t border-red-100 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    <span className="break-words">{error}</span>
                  </div>
                  {lastFailedQuestion ? (
                    <button
                      type="button"
                      onClick={handleRetry}
                      disabled={loading}
                      aria-label="إعادة المحاولة"
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>إعادة المحاولة</span>
                    </button>
                  ) : null}
                </div>
              ) : null}

              {/* Quick Prompts Bar when conversation is active */}
              {messages.length > 0 && isConfigured && quickPrompts.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 border-t border-slate-100 bg-slate-50/80 px-3 py-2">
                  {quickPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={loading}
                      onClick={() => void sendQuestion(prompt)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-sky-300 hover:bg-sky-50 hover:text-slate-900 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              ) : null}

              {/* Composer */}
              <form
                onSubmit={handleSubmit}
                className="flex items-center gap-2 border-t border-slate-200 bg-white p-3"
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={loading || !isConfigured}
                  placeholder={
                    isConfigured
                      ? "اكتب سؤالك هنا..."
                      : "المساعد غير مفعّل حالياً"
                  }
                  aria-label="اكتب سؤالك للمساعد التنفيذي"
                  className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:cursor-not-allowed disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={loading || !isConfigured || !input.trim()}
                  aria-label="إرسال السؤال"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-700 text-white transition-colors hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </button>
              </form>
            </>
          )}
        </div>
      ) : null}

          {/* Floating Action Buttons Stack (Bottom-Left) */}
      <div className="fixed bottom-4 left-4 z-40 flex flex-col items-center gap-3 sm:bottom-5 sm:left-5">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-label={
            open
              ? "إغلاق مساعد كونستراكشن أوربتس"
              : "فتح مساعد كونستراكشن أوربتس"
          }
          aria-expanded={open}
          title="مساعد كونستراكشن أوربتس"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-2 ring-accent/35 transition-all hover:scale-105 hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          {open ? <X className="h-5 w-5" /> : <Bot className="h-6 w-6" />}
        </button>

        <a
          href={WHATSAPP_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="مساعدة أو رفع يومية عبر واتساب"
          title="مساعدة أو رفع يومية عبر واتساب"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg ring-2 ring-emerald-400/35 transition-all hover:scale-105 hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <MessageCircle className="h-6 w-6" />
        </a>
      </div>
    </div>
  );
}
