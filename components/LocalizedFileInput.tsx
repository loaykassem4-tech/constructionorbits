"use client";

import { useRef, type MutableRefObject } from "react";
import { Paperclip } from "lucide-react";
import { useLanguage } from "@/components/LanguageProvider";

export interface LocalizedFileInputProps {
  inputRef?: MutableRefObject<HTMLInputElement | null>;
  accept?: string;
  capture?: "user" | "environment";
  disabled?: boolean;
  selectedFileName?: string | null;
  onChange: (file: File | null) => void;
  buttonText?: string;
  emptyText?: string;
  id?: string;
  name?: string;
  className?: string;
}

/**
 * Custom styled file input that hides the native browser button/text so
 * English strings ("Choose File / No file chosen") never leak into Arabic UI.
 */
export function LocalizedFileInput({
  inputRef,
  accept,
  capture,
  disabled = false,
  selectedFileName = null,
  onChange,
  buttonText,
  emptyText,
  id,
  name,
  className = "",
}: LocalizedFileInputProps) {
  const { locale, isRtl } = useLanguage();
  const fallbackRef = useRef<HTMLInputElement | null>(null);
  const resolvedRef = inputRef ?? fallbackRef;

  const chooseLabel =
    buttonText ?? (locale === "en" ? "Choose File" : "اختيار ملف");
  const noFileLabel =
    emptyText ?? (locale === "en" ? "No file chosen" : "لم يتم اختيار ملف");

  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className={`flex min-w-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-border dark:bg-background ${
        disabled ? "opacity-60" : ""
      } ${className}`}
    >
      <input
        ref={resolvedRef}
        id={id}
        name={name}
        type="file"
        disabled={disabled}
        accept={accept}
        capture={capture}
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
        className="sr-only"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => resolvedRef.current?.click()}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed dark:bg-accent/15 dark:text-accent dark:hover:bg-accent/25"
      >
        <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{chooseLabel}</span>
      </button>
      <span
        className={`min-w-0 flex-1 truncate ${
          selectedFileName
            ? "font-medium text-foreground"
            : "text-slate-500 dark:text-muted-foreground"
        }`}
        title={selectedFileName ?? noFileLabel}
      >
        {selectedFileName || noFileLabel}
      </span>
    </div>
  );
}
