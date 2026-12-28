"use client";

import { useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Info,
  Loader2,
  Send,
  Sparkles,
  User,
} from "lucide-react";

const SUGGESTED_QUESTIONS = [
  "إيه آخر المعوقات اللي ظهرت في الموقع؟",
  "كم عدد العمال المسجلين في آخر يومية؟",
  "لخص لي حالة يوميات الموقع المعلقة",
] as const;

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

export function AssistantChat({ isConfigured }: { isConfigured: boolean }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messageCounterRef = useRef(0);

  const sendQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || loading) return;

    setError(null);
    messageCounterRef.current += 1;
    const userMessage: ChatMessage = {
      id: `user-${messageCounterRef.current}`,
      role: "user",
      content: question,
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setLoading(true);

    setTimeout(() => {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }, 50);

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
        setError(
          data.error || "تعذر الحصول على إجابة من المساعد الذكي. يرجى المحاولة مرة أخرى."
        );
        return;
      }

      if (typeof data.answer !== "string" || !data.answer.trim()) {
        setError("تم استلام استجابة غير متوقعة من المساعد الذكي.");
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
      setError("تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  return (
    <div className="flex flex-col gap-4">
      {!isConfigured && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <div>
            <p className="font-semibold">المساعد الذكي قيد التجهيز</p>
            <p className="mt-0.5 opacity-90">
              لم يتم ربط المساعد الذكي بعد؛ سيتم تفعيله وربطه في المرحلة 1، الخطوة 2.
            </p>
          </div>
        </div>
      )}

      {/* Chat Container */}
      <div className="flex min-h-[520px] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        {/* Messages Area */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30">
                <Bot className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-foreground">
                مرحباً بك في المساعد الذكي للعمليات
              </h2>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                اسأل عن يوميات الموقع، أعداد العمالة، المعوقات الميدانية، أو ملخص التقارير المعلقة.
              </p>

              {/* Suggested Questions */}
              <div className="mt-6 w-full max-w-xl">
                <p className="mb-2.5 flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5 text-primary dark:text-accent" />
                  <span>أسئلة مقترحة</span>
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTED_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={loading || !isConfigured}
                      onClick={() => void sendQuestion(q)}
                      className="rounded-xl border border-border bg-muted/60 px-3.5 py-2 text-right text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <>
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex items-start gap-3 ${
                    msg.role === "user" ? "flex-row" : "flex-row"
                  }`}
                >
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
                        : "border border-border bg-muted/60 text-foreground"
                    }`}
                  >
                    {/* Strictly plain text rendering — never raw HTML */}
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
                  <div className="inline-flex items-center gap-2 rounded-2xl border border-border bg-muted/60 px-4 py-3 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin text-primary dark:text-accent" />
                    <span>جارٍ تحليل البيانات وصياغة الإجابة...</span>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </>
          )}
        </div>

        {/* Error Banner */}
        {error && (
          <div className="border-t border-red-300/60 bg-red-50 px-5 py-3 dark:border-red-500/30 dark:bg-red-500/10">
            <div className="flex items-center gap-2 text-sm text-red-900 dark:text-red-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-danger" />
              <span>{error}</span>
            </div>
          </div>
        )}

        {/* Quick Suggested Chips when conversation already started */}
        {messages.length > 0 && isConfigured && (
          <div className="flex flex-wrap gap-1.5 border-t border-border bg-muted/40 px-4 py-2.5">
            {SUGGESTED_QUESTIONS.map((q) => (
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
            onChange={(e) => setInput(e.target.value)}
            disabled={loading || !isConfigured}
            placeholder={
              isConfigured
                ? "اكتب سؤالك حول يوميات الموقع أو العمليات..."
                : "سيتم تفعيل الإدخال عند ربط المساعد الذكي (المرحلة 1، الخطوة 2)"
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
            <span className="hidden sm:inline">إرسال</span>
          </button>
        </form>
      </div>
    </div>
  );
}
