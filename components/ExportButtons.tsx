"use client";

import { Download, FileSpreadsheet } from "lucide-react";
import { tExport, type Locale } from "@/lib/i18n";

export function ExportButtons({
  onExportXlsx,
  onExportCsv,
  disabled = false,
  locale = "ar",
  size = "sm",
  xlsxLabel,
  csvLabel,
}: {
  onExportXlsx: () => void;
  onExportCsv: () => void;
  disabled?: boolean;
  locale?: Locale;
  size?: "xs" | "sm";
  xlsxLabel?: string;
  csvLabel?: string;
}) {
  const paddingClass =
    size === "xs" ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-1.5 text-xs";

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5 print:hidden">
      <button
        type="button"
        onClick={onExportXlsx}
        disabled={disabled}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-border bg-card font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 ${paddingClass}`}
      >
        <FileSpreadsheet className="h-3.5 w-3.5 text-success" />
        <span>{xlsxLabel ?? tExport("btn_excel", locale)}</span>
      </button>
      <button
        type="button"
        onClick={onExportCsv}
        disabled={disabled}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-border bg-card font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 ${paddingClass}`}
      >
        <Download className="h-3.5 w-3.5 text-primary dark:text-accent" />
        <span>{csvLabel ?? tExport("btn_csv", locale)}</span>
      </button>
    </div>
  );
}
