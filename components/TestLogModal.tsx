"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  X,
} from "lucide-react";

interface TestLogModalProps {
  triggerLabel?: string;
  triggerVariant?: "primary" | "secondary";
}

export function TestLogModal({
  triggerLabel = "إرسال يومية تجريبية",
  triggerVariant = "primary",
}: TestLogModalProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [senderPhone, setSenderPhone] = useState("");
  const [messageText, setMessageText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);

  const resetForm = () => {
    setProjectName("");
    setSenderPhone("");
    setMessageText("");
    setError(null);
    setSubmittedNotice(null);
  };

  const handleClose = () => {
    if (submitting) return;
    setOpen(false);
    resetForm();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmittedNotice(null);

    const pName = projectName.trim();
    const phone = senderPhone.trim();
    const msg = messageText.trim();

    if (!pName || !phone || !msg) {
      setError("يرجى تعبئة جميع الحقول المطلوبة.");
      return;
    }

    setSubmitting(true);
    try {
      const prefixed = msg.startsWith("[تجريبي]") ? msg : `[تجريبي] ${msg}`;
      const res = await fetch("/api/site-log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_name: pName,
          sender_phone: phone,
          message_text: prefixed,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };

      if (!res.ok) {
        setError(data.error || "تعذر إرسال اليومية التجريبية. يرجى المحاولة مرة أخرى.");
        return;
      }

      setSubmittedNotice(
        data.message ||
          "تم إرسال اليومية التجريبية للمعالجة. قد يستغرق ظهورها في الجدول بضع لحظات — اضغط على «تحديث» للتحقق."
      );
      setProjectName("");
      setSenderPhone("");
      setMessageText("");
    } catch {
      setError("تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefresh = () => {
    router.refresh();
  };

  const buttonClasses =
    triggerVariant === "primary"
      ? "inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-slate-800"
      : "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 shadow-xs transition-colors hover:bg-slate-50";

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClasses}>
        <Plus className="h-4 w-4" />
        <span>{triggerLabel}</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="test-log-modal-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={handleClose}
            aria-hidden="true"
          />

          <div className="relative z-10 w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2
                  id="test-log-modal-title"
                  className="text-lg font-bold text-slate-900"
                >
                  إرسال يومية تجريبية
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  سيتم تلقائياً إضافة البادئة <span className="font-semibold text-slate-700">[تجريبي]</span> إلى نص الرسالة قبل الإرسال.
                </p>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {submittedNotice ? (
              <div className="mt-5 space-y-4">
                <div className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-sky-600" />
                  <div>
                    <p className="font-semibold">تم إرسال الطلب إلى مسار المعالجة</p>
                    <p className="mt-1 text-sky-800">{submittedNotice}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleRefresh}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
                  >
                    <RefreshCw className="h-4 w-4" />
                    تحديث
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubmittedNotice(null)}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    إرسال يومية أخرى
                  </button>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="rounded-xl px-3 py-2 text-sm font-medium text-slate-500 hover:text-slate-800"
                  >
                    إغلاق
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                  >
                    {error}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="test-log-project"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    اسم المشروع <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="test-log-project"
                    type="text"
                    required
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    disabled={submitting}
                    placeholder="مثال: برج الرياض الإداري - أعمال التكييف"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="test-log-phone"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    رقم جوال المرسل <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="test-log-phone"
                    type="tel"
                    dir="ltr"
                    required
                    value={senderPhone}
                    onChange={(e) => setSenderPhone(e.target.value)}
                    disabled={submitting}
                    placeholder="+9665XXXXXXXX"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="test-log-message"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    نص اليومية <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    id="test-log-message"
                    rows={4}
                    required
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    disabled={submitting}
                    placeholder="ملخص الأعمال المنفذة، عدد العمالة، وأي معوقات في الموقع..."
                    className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-50"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={handleClose}
                    disabled={submitting}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        جارٍ الإرسال...
                      </>
                    ) : (
                      <>
                        <Send className="h-4 w-4" />
                        إرسال
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
