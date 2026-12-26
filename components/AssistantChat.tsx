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
          className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-950"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">المساعد الذكي قيد التجهيز</p>
            <p className="mt-0.5 text-amber-900">
              لم يتم ربط المساعد الذكي بعد؛ سيتم تفعيله وربطه في المرحلة 1، الخطوة 2.
            </p>
          </div>
        </div>
      )}

      {/* Chat Container */}
      <div className="flex min-h-[520px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        {/* Messages Area */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 text-sky-600 ring-1 ring-sky-200/80">
                <Bot className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-slate-900">
                مرحباً بك في المساعد الذكي للعمليات
              </h2>
              <p className="mt-1 max-w-md text-sm text-slate-500">
                اسأل عن يوميات الموقع، أعداد العمالة، المعوقات الميدانية، أو ملخص التقارير المعلقة.
              </p>

              {/* Suggested Questions */}
              <div className="mt-6 w-full max-w-xl">
                <p className="mb-2.5 flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500">
                  <Sparkles className="h-3.5 w-3.5 text-sky-600" />
                  <span>أسئلة مقترحة</span>
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTED_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={loading || !isConfigured}
                      onClick={() => void sendQuestion(q)}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-right text-sm font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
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
                        ? "bg-slate-900 text-white"
                        : "bg-sky-50 text-sky-700 ring-1 ring-sky-200/70"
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
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 bg-slate-50 text-slate-800"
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
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-200/70">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                    <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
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
          <div className="border-t border-red-100 bg-red-50 px-5 py-3">
            <div className="flex items-center gap-2 text-sm text-red-800">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          </div>
        )}

        {/* Quick Suggested Chips when conversation already started */}
        {messages.length > 0 && isConfigured && (
          <div className="flex flex-wrap gap-1.5 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5">
            {SUGGESTED_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => void sendQuestion(q)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 border-t border-slate-200 bg-white p-3.5"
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
            className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:cursor-not-allowed disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={loading || !isConfigured || !input.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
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
