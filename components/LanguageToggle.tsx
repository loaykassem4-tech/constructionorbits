"use client";

import { Languages } from "lucide-react";
import { useLanguage } from "@/components/LanguageProvider";

export function LanguageToggle() {
  const { locale, toggleLocale } = useLanguage();
  const label =
    locale === "ar" ? "Switch language to English" : "تبديل اللغة إلى العربية";

  return (
    <button
      type="button"
      onClick={toggleLocale}
      aria-label={label}
      title={label}
      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <Languages
        className="h-4 w-4 text-primary dark:text-accent"
        aria-hidden="true"
      />
      <span className="inline-flex items-center gap-1 font-mono text-[11px] tracking-wide">
        <span
          className={
            locale === "ar"
              ? "font-bold text-primary dark:text-accent"
              : "text-muted-foreground"
          }
        >
          AR
        </span>
        <span className="text-border">/</span>
        <span
          className={
            locale === "en"
              ? "font-bold text-primary dark:text-accent"
              : "text-muted-foreground"
          }
        >
          EN
        </span>
      </span>
    </button>
  );
}
