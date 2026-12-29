import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MinusCircle,
  XCircle,
} from "lucide-react";
import {
  getEvmIndexBadgeMeta,
  getLogStatusMeta,
  getProjectStatusMeta,
  getReviewStatusMeta,
} from "@/lib/format";
import type { Locale } from "@/lib/i18n";

export function LogStatusBadge({
  status,
  locale = "ar",
}: {
  status: string | null | undefined;
  locale?: Locale;
}) {
  const meta = getLogStatusMeta(status, locale);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass}`}
        aria-hidden="true"
      />
      <span>{meta.label}</span>
    </span>
  );
}

export function ReviewStatusBadge({
  status,
  locale = "ar",
}: {
  status: string | null | undefined;
  locale?: Locale;
}) {
  const meta = getReviewStatusMeta(status, locale);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass}`}
        aria-hidden="true"
      />
      <span>{meta.label}</span>
    </span>
  );
}

export function ProjectStatusBadge({
  status,
  locale = "ar",
}: {
  status: string | null | undefined;
  locale?: Locale;
}) {
  const meta = getProjectStatusMeta(status, locale);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass}`}
        aria-hidden="true"
      />
      <span>{meta.label}</span>
    </span>
  );
}

export function EvmIndexBadge({
  value,
  isBudgeted = true,
  title,
}: {
  value: number | null | undefined;
  isBudgeted?: boolean;
  title?: string;
}) {
  const meta = getEvmIndexBadgeMeta(value, { isBudgeted });
  const StatusIcon =
    !isBudgeted || value === null || value === undefined || !Number.isFinite(value)
      ? MinusCircle
      : value >= 1
        ? CheckCircle2
        : value >= 0.85
          ? Clock
          : value < 0.85
            ? AlertTriangle
            : XCircle;

  return (
    <span
      title={
        title ??
        (!isBudgeted
          ? "الميزانية التقديرية (BAC) غير مُعدّة بعد (0 ر.س)"
          : undefined)
      }
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${meta.badgeClass}`}
    >
      <StatusIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}
