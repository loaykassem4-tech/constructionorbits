"use client";

import { useState } from "react";
import { Check, Copy, X } from "lucide-react";
import {
  buildExecutiveBrief,
  type ExecutiveBriefInput,
} from "@/lib/executive-brief";
import type { Locale } from "@/lib/i18n";

export function ExecutiveBriefButton({
  input,
  defaultLocale = "ar",
}: {
  input: ExecutiveBriefInput;
  defaultLocale?: Locale;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [fallbackText, setFallbackText] = useState("");
  const [locale, setLocale] = useState<Locale>(defaultLocale);

  const handleCopy = async (targetLocale: Locale = locale) => {
    const text = buildExecutiveBrief(input, targetLocale);
    setFallbackText(text);

    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      try {
        await navigator.clipboard.writeText(text);
        setStatus("copied");
        setTimeout(() => setStatus("idle"), 2500);
        return;
      } catch {
        // Fall through to manual copy modal
      }
    }

    setStatus("error");
    setFallbackOpen(true);
  };

  return (
    <div className="relative inline-flex items-center gap-1.5 print:hidden">
      <button
        type="button"
        onClick={() => void handleCopy(locale)}
        className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
      >
        {status === "copied" ? (
          <Check className="h-3.5 w-3.5 text-success" />
        ) : (
          <Copy className="h-3.5 w-3.5 text-primary dark:text-accent" />
        )}
        <span>
          {status === "copied" ? "تم نسخ الملخص التنفيذي" : "نسخ الملخص التنفيذي"}
        </span>
      </button>

      {fallbackOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="نسخ الملخص التنفيذي يدوياً"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-xl space-y-3 rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">
                نسخ الملخص التنفيذي يدوياً
              </h3>
              <button
                type="button"
                onClick={() => setFallbackOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              تعذر الوصول التلقائي إلى الحافظة. انسخ النص التالي يدوياً (Ctrl+C):
            </p>
            <div className="flex items-center gap-2">
              {(["ar", "en"] as const).map((lng) => (
                <button
                  key={lng}
                  type="button"
                  onClick={() => {
                    setLocale(lng);
                    setFallbackText(buildExecutiveBrief(input, lng));
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    locale === lng
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-background text-foreground"
                  }`}
                >
                  {lng === "ar" ? "العربية" : "English"}
                </button>
              ))}
            </div>
            <textarea
              readOnly
              value={fallbackText}
              dir={locale === "ar" ? "rtl" : "ltr"}
              rows={10}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-xl border border-border bg-background p-3 font-mono text-xs text-foreground"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setFallbackOpen(false)}
                className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
