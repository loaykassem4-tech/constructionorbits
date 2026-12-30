"use client";

import Link from "next/link";
import { ArrowRight, Printer } from "lucide-react";
import { BRAND_ASSETS, COMPANY_BRAND } from "@/lib/company-brand";
import { tPrint, type Locale } from "@/lib/i18n";
import { formatPrintDateTime } from "@/lib/print-format";

export interface PrintMetaItem {
  label: string;
  value: string;
}

export interface PrintSignatureBlock {
  roleLabel: string;
  nameHint?: string;
}

export function PrintReportShell({
  orientation,
  title,
  subtitle,
  backHref,
  meta = [],
  signatures = [],
  generatedAtIso,
  locale = "ar",
  watermark = null,
  children,
}: {
  orientation: "portrait" | "landscape";
  title: string;
  subtitle?: string;
  backHref: string;
  meta?: ReadonlyArray<PrintMetaItem>;
  signatures?: ReadonlyArray<PrintSignatureBlock>;
  generatedAtIso: string;
  locale?: Locale;
  watermark?: string | null;
  children: React.ReactNode;
}) {
  const dir = locale === "ar" ? "rtl" : "ltr";
  const pageName =
    orientation === "landscape" ? "coc-landscape-report" : "coc-portrait-report";
  const maxWidthClass =
    orientation === "landscape" ? "max-w-[277mm]" : "max-w-[190mm]";

  return (
    <div dir={dir} className="min-h-screen space-y-4">
      {/* Scoped named @page rule so Portrait, Landscape, and existing IPC print never conflict */}
      <style>{`
        @page coc-portrait-report {
          size: A4 portrait;
          margin: 10mm 12mm;
        }
        @page coc-landscape-report {
          size: A4 landscape;
          margin: 8mm 10mm;
        }
        @media print {
          .${pageName} {
            page: ${pageName};
            background: #FFFFFF !important;
            color: #0F172A !important;
            box-shadow: none !important;
            border: none !important;
            padding: 0 !important;
            margin: 0 !important;
            max-width: none !important;
            width: 100% !important;
            direction: ${dir} !important;
          }
          .${pageName} thead {
            display: table-header-group;
          }
          .${pageName} tr,
          .${pageName} .print-avoid-break {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        }
      `}</style>

      {/* Toolbar (hidden on print) */}
      <div
        className={`mx-auto flex ${maxWidthClass} flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-xs print:hidden`}
      >
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>{tPrint("back", locale)}</span>
        </Link>

        <div className="flex items-center gap-2">
          <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
            {orientation === "landscape"
              ? tPrint("orientation_landscape", locale)
              : tPrint("orientation_portrait", locale)}
          </span>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{tPrint("print_button", locale)}</span>
          </button>
        </div>
      </div>

      {/* Printable A4 Sheet — ALWAYS white background & dark text regardless of Dark Mode */}
      <article
        style={{ colorScheme: "light" }}
        className={`${pageName} relative mx-auto ${maxWidthClass} overflow-hidden rounded-2xl border border-slate-300 bg-white p-6 text-slate-900 shadow-sm`}
      >
        {watermark ? (
          <div
            aria-label={watermark}
            className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center select-none print:fixed"
            style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}
          >
            <span className="-rotate-30 rounded-2xl border-8 border-red-600/25 px-10 py-4 text-6xl font-black tracking-widest text-red-600/20 uppercase sm:text-7xl">
              {watermark}
            </span>
          </div>
        ) : null}
        {/* Company & Report Header (div role="banner" so global print CSS `header { display: none }` never hides it) */}
        <div
          role="banner"
          className="print-avoid-break flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4"
        >
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={BRAND_ASSETS.logoBlue}
              alt={COMPANY_BRAND.shortNameEn}
              className="h-12 w-auto rounded object-contain"
            />
            <div>
              <p className="text-sm font-bold text-slate-900">
                {COMPANY_BRAND.nameAr}
              </p>
              <p className="text-[10px] font-semibold tracking-wide text-slate-600">
                {COMPANY_BRAND.nameEn}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-600">
                {COMPANY_BRAND.unifiedNumber} • {COMPANY_BRAND.email}
              </p>
            </div>
          </div>

          <div className="text-end">
            <h1 className="text-lg font-extrabold text-slate-900">{title}</h1>
            {subtitle ? (
              <p className="mt-0.5 text-xs font-medium text-slate-600">
                {subtitle}
              </p>
            ) : null}
            <p className="mt-1 text-[10px] text-slate-500 tabular-nums">
              {tPrint("printed_at", locale)}:{" "}
              {formatPrintDateTime(generatedAtIso, locale)} (Asia/Riyadh)
            </p>
          </div>
        </div>

        {/* Metadata Grid */}
        {meta.length > 0 ? (
          <div className="print-avoid-break mt-4 grid grid-cols-2 gap-2 rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs sm:grid-cols-4">
            {meta.map((item, idx) => (
              <div key={`${item.label}-${idx}`}>
                <p className="text-[10px] font-semibold text-slate-500">
                  {item.label}
                </p>
                <p className="mt-0.5 font-bold text-slate-900 tabular-nums">
                  {item.value}
                </p>
              </div>
            ))}
          </div>
        ) : null}

        {/* Report Body */}
        <div className="mt-4 space-y-4">{children}</div>

        {/* Signatures Block */}
        {signatures.length > 0 ? (
          <section className="print-avoid-break mt-8 grid grid-cols-3 gap-6 border-t border-slate-300 pt-5 text-center text-xs">
            {signatures.map((sig, idx) => (
              <div key={`${sig.roleLabel}-${idx}`} className="space-y-8">
                <div>
                  <p className="font-bold text-slate-900">{sig.roleLabel}</p>
                  {sig.nameHint ? (
                    <p className="mt-0.5 text-[10px] text-slate-500">
                      {sig.nameHint}
                    </p>
                  ) : null}
                </div>
                <div className="border-t border-dashed border-slate-500 pt-1.5 text-[10px] text-slate-500">
                  {tPrint("signature_line", locale)}
                </div>
              </div>
            ))}
          </section>
        ) : null}

        {/* Footer note */}
        <footer className="print-avoid-break mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[10px] text-slate-500">
          <span>
            {COMPANY_BRAND.shortNameAr} — {COMPANY_BRAND.website}
          </span>
          <span className="tabular-nums">
            {tPrint("calendar_note", locale)}
          </span>
        </footer>
      </article>
    </div>
  );
}
