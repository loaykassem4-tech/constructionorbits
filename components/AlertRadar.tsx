import Link from "next/link";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Compass,
  FileCheck2,
  Info,
  Package,
  Radar,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { AlertRadarData, AlertRadarSeverity } from "@/lib/data";
import type { Locale } from "@/lib/i18n";

function getSeverityMeta(
  severity: AlertRadarSeverity,
  locale: Locale = "ar"
): {
  label: string;
  badgeClass: string;
  icon: typeof AlertOctagon;
} {
  const isEn = locale === "en";
  switch (severity) {
    case "critical":
      return {
        label: isEn ? "Critical" : "حرج",
        badgeClass:
          "bg-red-50 text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30",
        icon: AlertOctagon,
      };
    case "warning":
      return {
        label: isEn ? "Warning" : "تنبيه",
        badgeClass:
          "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
        icon: AlertTriangle,
      };
    default:
      return {
        label: isEn ? "Info" : "للمتابعة",
        badgeClass:
          "bg-sky-50 text-sky-900 ring-1 ring-inset ring-sky-300 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
        icon: Info,
      };
  }
}

function getSourceIcon(
  key: "daily_logs" | "boq_margin" | "procurement" | "guarantees" | "submittals" | "precon"
) {
  switch (key) {
    case "daily_logs":
      return ClipboardList;
    case "boq_margin":
      return ShieldAlert;
    case "procurement":
      return Package;
    case "guarantees":
      return ShieldCheck;
    case "submittals":
      return FileCheck2;
    case "precon":
      return Compass;
  }
}

function getSourceLabel(
  key: "daily_logs" | "boq_margin" | "procurement" | "guarantees" | "submittals" | "precon",
  fallbackLabel: string,
  locale: Locale = "ar"
): string {
  if (locale === "ar") return fallbackLabel;
  switch (key) {
    case "daily_logs":
      return "Daily Logs";
    case "boq_margin":
      return "BOQ Margin";
    case "procurement":
      return "Procurement";
    case "guarantees":
      return "Guarantees & Insurance";
    case "submittals":
      return "Overdue Submittals";
    case "precon":
      return "Pre-Con Offers";
    default:
      return fallbackLabel;
  }
}

export function AlertRadarSkeleton({ locale = "ar" }: { locale?: Locale }) {
  const isEn = locale === "en";
  return (
    <section
      aria-label={isEn ? "Loading Alert Radar" : "جارٍ تحميل رادار التنبيهات"}
      aria-busy="true"
      className="rounded-2xl border border-border bg-card p-5 shadow-xs"
    >
      <div className="flex items-center gap-2.5">
        <div className="h-9 w-9 animate-pulse rounded-xl bg-muted" />
        <div className="space-y-1.5">
          <div className="h-4 w-36 animate-pulse rounded bg-muted" />
          <div className="h-3 w-56 animate-pulse rounded bg-muted" />
        </div>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="h-16 animate-pulse rounded-xl bg-muted" />
        <div className="h-16 animate-pulse rounded-xl bg-muted" />
        <div className="h-16 animate-pulse rounded-xl bg-muted" />
      </div>
    </section>
  );
}

export function AlertRadar({
  data,
  isLoading = false,
  locale = "ar",
}: {
  data: AlertRadarData;
  isLoading?: boolean;
  locale?: Locale;
}) {
  const isEn = locale === "en";

  if (isLoading) {
    return <AlertRadarSkeleton locale={locale} />;
  }

  // State 3: Full load failure
  if (data.status === "error") {
    return (
      <section
        role="alert"
        aria-label={isEn ? "Alert Radar" : "رادار التنبيهات"}
        className="rounded-2xl border border-red-300 bg-red-50 p-5 text-red-900 shadow-xs dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
      >
        <div className="flex items-start gap-3">
          <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
          <div className="min-w-0">
            <h2 className="text-sm font-bold">
              {isEn
                ? "Unable to load Alert Radar"
                : "تعذّر تحميل رادار التنبيهات"}
            </h2>
            <p className="mt-1 text-xs leading-relaxed opacity-90">
              {isEn
                ? "Could not load alert indicators from the server right now. Please refresh the page to retry."
                : "لم نتمكن من قراءة مؤشرات التنبيهات من الخادم حالياً. يُرجى تحديث الصفحة لإعادة المحاولة."}
            </p>
          </div>
        </div>
      </section>
    );
  }

  // State 2: All permitted sources succeeded AND zero alerts
  if (data.status === "ok" && data.totalAlerts === 0) {
    return (
      <section
        aria-label={isEn ? "Alert Radar" : "رادار التنبيهات"}
        className="rounded-2xl border border-emerald-300/80 bg-emerald-50/70 p-4 shadow-xs dark:border-emerald-500/30 dark:bg-emerald-500/10"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600/15 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-emerald-950 dark:text-emerald-100">
                {isEn
                  ? "Alert Radar — No critical alerts right now"
                  : "رادار التنبيهات — لا توجد تنبيهات حرجة حالياً"}
              </h2>
              <p className="mt-0.5 text-xs text-emerald-800 dark:text-emerald-200/80">
                {isEn
                  ? "All indicators within your role scope are stable and need no immediate action."
                  : "جميع المؤشرات ضمن نطاق صلاحياتك مستقرة ولا تتطلب تدخلاً فورياً."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {data.sources.map((src) => (
              <span
                key={src.key}
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/80 bg-card/80 px-2.5 py-1 text-[11px] font-semibold text-foreground tabular-nums dark:border-emerald-500/30"
              >
                <span>{getSourceLabel(src.key, src.label, locale)}:</span>
                <span className="text-emerald-800 dark:text-emerald-300">0</span>
              </span>
            ))}
          </div>
        </div>
      </section>
    );
  }

  // State 4 (Partial) or Active Alerts
  return (
    <section
      aria-label={isEn ? "Alert Radar" : "رادار التنبيهات"}
      className="rounded-2xl border border-border bg-card p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30">
            <Radar className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-foreground">
                {isEn ? "Alert Radar" : "رادار التنبيهات"}
              </h2>
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold tabular-nums text-amber-950 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30">
                {isEn
                  ? `${data.totalAlerts} ${data.totalAlerts === 1 ? "alert" : "alerts"}`
                  : `${data.totalAlerts} تنبيه`}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {isEn
                ? "Sorted by priority and severity within your current access scope."
                : "مرتّبة حسب الأولوية والخطورة ضمن نطاق صلاحياتك الحالية."}
            </p>
          </div>
        </div>

        {/* Source Counters */}
        <div className="flex flex-wrap gap-2">
          {data.sources.map((src) => {
            const Icon = getSourceIcon(src.key);
            const hasError = Boolean(src.error);
            return (
              <div
                key={src.key}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                  hasError
                    ? "border-red-300 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
                    : src.count > 0
                      ? "border-border bg-muted/70 text-foreground"
                      : "border-border bg-card text-muted-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{getSourceLabel(src.key, src.label, locale)}:</span>
                <span className="font-bold tabular-nums">
                  {hasError ? (isEn ? "Error" : "تعذّر") : src.count}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Partial Failure Notice (NEVER claims "no alerts") */}
      {data.status === "partial" ? (
        <div
          role="alert"
          className="mt-3.5 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <span>
            {isEn
              ? `Partial load: failed to fetch (${data.failedSources.join(", ")}). Results below exclude failed sources.`
              : `تحميل جزئي: تعذّر جلب بيانات (${data.failedSources.join("، ")}). النتائج المعروضة أدناه لا تشمل المصادر المتعثّرة.`}
          </span>
        </div>
      ) : null}

      {/* Amendment F: Expired Guarantee Overflow Banner (never hidden by 6-item cap) */}
      {(() => {
        const visibleExpired = data.items.filter(
          (i) => i.isExpiredGuarantee
        ).length;
        const hasHiddenExpired = data.expiredGuaranteesCount > visibleExpired;
        if (!hasHiddenExpired) return null;
        return (
          <div
            role="alert"
            className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-950 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          >
            <div className="flex items-center gap-2">
              <AlertOctagon className="h-4 w-4 shrink-0 text-danger" />
              <span>
                {isEn
                  ? `${data.expiredGuaranteesCount} expired ${data.expiredGuaranteesCount === 1 ? "guarantee/policy" : "guarantees/policies"} active — some are not shown in the top 6 items.`
                  : `يوجد ${data.expiredGuaranteesCount} ضمان/وثيقة تأمين منتهية ونشطة (بعضها غير ظاهر ضمن أعلى 6 تنبيهات).`}
              </span>
            </div>
            <Link
              href={data.expiredGuaranteesHref}
              className="font-bold underline hover:opacity-80"
            >
              {isEn ? "View all expired" : "عرض جميع المنتهية"}
            </Link>
          </div>
        );
      })()}

      {/* Top Prioritized Alert Items */}
      {data.items.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {data.items.map((item) => {
            const meta = getSeverityMeta(item.severity, locale);
            const SevIcon = meta.icon;
            return (
              <Link
                key={item.id}
                href={item.href}
                className="group flex items-center justify-between gap-3 rounded-xl border border-border bg-background/60 px-3.5 py-3 transition-all hover:border-primary/40 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:hover:border-accent/40"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                    >
                      <SevIcon className="h-3 w-3" aria-hidden="true" />
                      <span>{meta.label}</span>
                    </span>
                    <p className="truncate text-sm font-semibold text-foreground">
                      {item.title}
                    </p>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {item.subtitle}
                  </p>
                </div>
                <ArrowLeft
                  className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:text-primary dark:group-hover:text-accent ${
                    isEn ? "rotate-180 group-hover:translate-x-0.5" : "group-hover:-translate-x-0.5"
                  }`}
                  aria-hidden="true"
                />
              </Link>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
