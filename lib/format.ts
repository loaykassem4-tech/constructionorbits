export const RIYADH_TIMEZONE = "Asia/Riyadh";

/**
 * Returns today's date in Asia/Riyadh as YYYY-MM-DD.
 */
export function getRiyadhTodayISO(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: RIYADH_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

/**
 * Returns the inclusive 7-day date range ending today in Asia/Riyadh.
 * Example: if today is 2026-12-26, returns { startDate: "2026-12-20", endDate: "2026-12-26" }.
 */
export function getRiyadhLast7DaysRange(now: Date = new Date()): {
  startDate: string;
  endDate: string;
} {
  const endDate = getRiyadhTodayISO(now);
  const [yearStr, monthStr, dayStr] = endDate.split("-");
  const utcDate = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr) - 6)
  );
  const startDate = utcDate.toISOString().slice(0, 10);
  return { startDate, endDate };
}

export function formatRiyadhDate(
  value: string | null | undefined,
  fallback?: string,
  locale: "ar" | "en" = "ar"
): string {
  const defaultFallback = locale === "en" ? "N/A" : "غير متوفر";
  if (!value) return fallback ?? defaultFallback;
  // Handle pure DATE values (YYYY-MM-DD) without shifting timezone
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = isDateOnly ? new Date(`${value}T12:00:00+03:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return fallback ?? defaultFallback;

  const intlLocale = locale === "en" ? "en-GB" : "ar-SA-u-nu-latn";
  return new Intl.DateTimeFormat(intlLocale, {
    timeZone: RIYADH_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function formatRiyadhTime(
  value: string | null | undefined,
  fallback = "",
  locale: "ar" | "en" = "ar"
): string {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;

  const intlLocale = locale === "en" ? "en-US" : "ar-SA-u-nu-latn";
  return new Intl.DateTimeFormat(intlLocale, {
    timeZone: RIYADH_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function formatRiyadhDateTime(
  value: string | null | undefined,
  fallback?: string,
  locale: "ar" | "en" = "ar"
): string {
  const defaultFallback = locale === "en" ? "N/A" : "غير متوفر";
  if (!value) return fallback ?? defaultFallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback ?? defaultFallback;

  const intlLocale = locale === "en" ? "en-GB" : "ar-SA-u-nu-latn";
  return new Intl.DateTimeFormat(intlLocale, {
    timeZone: RIYADH_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatSAR(
  amount: number | string | null | undefined,
  fallback?: string,
  locale: "ar" | "en" = "ar"
): string {
  const defaultFallback = locale === "en" ? "N/A" : "غير متوفر";
  if (amount === null || amount === undefined || amount === "") {
    return fallback ?? defaultFallback;
  }
  const num = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(num)) return fallback ?? defaultFallback;

  if (locale === "en") {
    const formatted = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
    return `SAR ${formatted}`;
  }

  return new Intl.NumberFormat("ar-SA-u-nu-latn", {
    style: "currency",
    currency: "SAR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatNullableNumber(
  value: number | string | null | undefined,
  fallback = "—",
  locale: "ar" | "en" = "ar"
): string {
  if (value === null || value === undefined || value === "") return fallback;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;

  return new Intl.NumberFormat(locale === "en" ? "en-US" : "ar-SA-u-nu-latn", {
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatIndexValue(
  value: number | string | null | undefined,
  fallback = "—",
  locale: "ar" | "en" = "ar"
): string {
  if (value === null || value === undefined || value === "") return fallback;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;

  return new Intl.NumberFormat(locale === "en" ? "en-US" : "ar-SA-u-nu-latn", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatPercent(
  value: number | string | null | undefined,
  fallback = "—",
  locale: "ar" | "en" = "ar"
): string {
  if (value === null || value === undefined || value === "") return fallback;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;

  const formatted = new Intl.NumberFormat(
    locale === "en" ? "en-US" : "ar-SA-u-nu-latn",
    { maximumFractionDigits: 1 }
  ).format(num);
  return `${formatted}%`;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function getMepSpecialtyLabel(
  specialty: string | null | undefined,
  locale: "ar" | "en" = "ar"
): string {
  const isEn = locale === "en";
  switch (specialty) {
    case "electrical":
      return isEn ? "Electrical" : "كهرباء";
    case "mechanical":
      return isEn ? "Mechanical" : "ميكانيكا";
    case "plumbing":
      return isEn ? "Plumbing" : "سباكة";
    case "fire_fighting":
      return isEn ? "Fire Fighting" : "مكافحة حريق";
    case "hvac":
      return isEn ? "HVAC" : "تكييف وتبريد";
    case "low_current":
      return isEn ? "Low Current" : "تيار خفيف";
    case "data":
      return isEn ? "Data & Networks" : "بيانات وشبكات";
    case "generators":
      return isEn ? "Generators" : "مولدات";
    case "civil":
      return isEn ? "Civil" : "مدني";
    case "finishing":
      return isEn ? "Finishing" : "تشطيبات";
    case "general":
      return isEn ? "General" : "عام";
    case "other":
      return isEn ? "Other" : "أخرى";
    default:
      return specialty || "—";
  }
}

export const NOT_BUDGETED_LABEL_AR = "غير مُعدّ ميزانية (N/A)";
export const NOT_BUDGETED_SHORT_AR = "N/A";

/**
 * Returns true when a project or BOQ item has an established positive budget (BAC > 0).
 * Imported BOQs start with budget_unit_cost = 0, so cost-dependent metrics must show N/A.
 */
export function hasEstablishedBudget(
  bac: number | null | undefined
): boolean {
  return typeof bac === "number" && Number.isFinite(bac) && bac > 0;
}

/**
 * Formats a budget-dependent SAR metric. Returns NOT_BUDGETED_LABEL_AR when BAC <= 0.
 */
export function formatBudgetDependentSAR(
  amount: number | string | null | undefined,
  bac: number | null | undefined,
  fallback?: string,
  locale: "ar" | "en" = "ar"
): string {
  if (!hasEstablishedBudget(bac)) {
    return (
      fallback ?? (locale === "en" ? "Not Budgeted (N/A)" : NOT_BUDGETED_LABEL_AR)
    );
  }
  return formatSAR(amount, "—", locale);
}

export function getEvmIndexBadgeMeta(
  value: number | null | undefined,
  options?: { isBudgeted?: boolean }
): {
  label: string;
  badgeClass: string;
} {
  if (options?.isBudgeted === false) {
    return {
      label: NOT_BUDGETED_SHORT_AR,
      badgeClass:
        "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-300 dark:bg-slate-700/40 dark:text-slate-300 dark:ring-slate-600",
    };
  }
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return {
      label: "—",
      badgeClass:
        "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-300 dark:bg-slate-700/40 dark:text-slate-300 dark:ring-slate-600",
    };
  }

  const label = formatIndexValue(value);
  if (value >= 1) {
    return {
      label,
      badgeClass:
        "bg-emerald-50 text-emerald-900 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
    };
  }
  if (value >= 0.85) {
    return {
      label,
      badgeClass:
        "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
    };
  }
  return {
    label,
    badgeClass:
      "bg-red-50 text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30",
  };
}

export function getProjectStatusMeta(
  status: string | null | undefined,
  locale: "ar" | "en" = "ar"
): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  const isEn = locale === "en";
  if (!status) {
    return {
      label: isEn ? "Unspecified" : "غير محدد",
      badgeClass:
        "bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-300 dark:bg-slate-700/40 dark:text-slate-200 dark:ring-slate-600",
      dotClass: "bg-slate-500 dark:bg-slate-400",
    };
  }

  const normalized = status.toLowerCase().trim();
  switch (normalized) {
    case "active":
    case "in_progress":
    case "ongoing":
      return {
        label: isEn ? "Active" : "نشط",
        badgeClass:
          "bg-emerald-50 text-emerald-900 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
        dotClass: "bg-emerald-600 dark:bg-emerald-400",
      };
    case "completed":
    case "closed":
      return {
        label: isEn ? "Completed" : "مكتمل",
        badgeClass:
          "bg-sky-50 text-sky-900 ring-1 ring-inset ring-sky-300 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
        dotClass: "bg-sky-600 dark:bg-sky-400",
      };
    case "on_hold":
    case "paused":
    case "planning":
    case "draft":
      return {
        label:
          normalized === "planning"
            ? isEn
              ? "Planning"
              : "قيد التخطيط"
            : normalized === "draft"
              ? isEn
                ? "Draft"
                : "مسودة"
              : isEn
                ? "On Hold"
                : "معلّق",
        badgeClass:
          "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
        dotClass: "bg-amber-600 dark:bg-amber-400",
      };
    case "delayed":
    case "at_risk":
    case "cancelled":
    case "canceled":
      return {
        label:
          normalized === "cancelled" || normalized === "canceled"
            ? isEn
              ? "Cancelled"
              : "ملغي"
            : isEn
              ? "Delayed"
              : "متأخر",
        badgeClass:
          "bg-red-50 text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30",
        dotClass: "bg-red-600 dark:bg-red-400",
      };
    default:
      return {
        label: status,
        badgeClass:
          "bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-300 dark:bg-slate-700/40 dark:text-slate-200 dark:ring-slate-600",
        dotClass: "bg-slate-500 dark:bg-slate-400",
      };
  }
}

export function getLogStatusMeta(
  status: string | null | undefined,
  locale: "ar" | "en" = "ar"
): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  const isEn = locale === "en";
  switch (status) {
    case "draft":
      return {
        label: isEn ? "Draft" : "مسودة",
        badgeClass:
          "bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-300 dark:bg-slate-700/40 dark:text-slate-200 dark:ring-slate-600",
        dotClass: "bg-slate-500 dark:bg-slate-400",
      };
    case "submitted":
    case "pending_approval":
      return {
        label: isEn ? "Pending Approval" : "مقدّم للاعتماد",
        badgeClass:
          "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
        dotClass: "bg-amber-600 dark:bg-amber-400",
      };
    case "approved":
      return {
        label: isEn ? "Approved" : "معتمد",
        badgeClass:
          "bg-emerald-50 text-emerald-900 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
        dotClass: "bg-emerald-600 dark:bg-emerald-400",
      };
    case "rejected":
      return {
        label: isEn ? "Rejected" : "مرفوض",
        badgeClass:
          "bg-red-50 text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30",
        dotClass: "bg-red-600 dark:bg-red-400",
      };
    default:
      return {
        label: status || (isEn ? "Unspecified" : "غير محدد"),
        badgeClass:
          "bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-300 dark:bg-slate-700/40 dark:text-slate-200 dark:ring-slate-600",
        dotClass: "bg-slate-500 dark:bg-slate-400",
      };
  }
}

export function getReviewStatusMeta(
  status: string | null | undefined,
  locale: "ar" | "en" = "ar"
): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  const isEn = locale === "en";
  if (!status) {
    return {
      label: isEn ? "N/A" : "غير متوفر",
      badgeClass:
        "bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-300 dark:bg-slate-700/40 dark:text-slate-200 dark:ring-slate-600",
      dotClass: "bg-slate-500 dark:bg-slate-400",
    };
  }

  const normalized = status.toLowerCase().trim();
  if (
    normalized === "draft" ||
    normalized === "pending" ||
    normalized === "pending_approval" ||
    normalized === "submitted" ||
    normalized === "needs_review" ||
    normalized === "in_review"
  ) {
    const label =
      normalized === "draft"
        ? isEn
          ? "Draft"
          : "مسودة"
        : normalized === "pending_approval"
          ? isEn
            ? "Pending Approval"
            : "بانتظار الاعتماد"
          : isEn
            ? "Pending Review"
            : "بانتظار المراجعة";
    return {
      label,
      badgeClass:
        "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
      dotClass: "bg-amber-600 dark:bg-amber-400",
    };
  }
  if (
    normalized === "approved" ||
    normalized === "passed" ||
    normalized === "reviewed" ||
    normalized === "completed"
  ) {
    return {
      label:
        normalized === "approved"
          ? isEn
            ? "Approved"
            : "معتمد"
          : isEn
            ? "Reviewed"
            : "تمت المراجعة",
      badgeClass:
        "bg-emerald-50 text-emerald-900 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
      dotClass: "bg-emerald-600 dark:bg-emerald-400",
    };
  }
  if (
    normalized === "rejected" ||
    normalized === "failed" ||
    normalized === "flagged"
  ) {
    return {
      label:
        normalized === "rejected"
          ? isEn
            ? "Rejected"
            : "مرفوض"
          : isEn
            ? "Needs Correction"
            : "يتطلب تصحيح",
      badgeClass:
        "bg-red-50 text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30",
      dotClass: "bg-red-600 dark:bg-red-400",
    };
  }

  return {
    label: status,
    badgeClass:
      "bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-300 dark:bg-slate-700/40 dark:text-slate-200 dark:ring-slate-600",
    dotClass: "bg-slate-500 dark:bg-slate-400",
  };
}

export function getSourceChannelLabel(
  channel: string | null | undefined,
  locale: "ar" | "en" = "ar"
): string {
  const isEn = locale === "en";
  switch (channel) {
    case "whatsapp":
      return isEn ? "WhatsApp" : "واتساب";
    case "webhook":
      return isEn ? "Automated Webhook" : "تكامل تلقائي";
    case "web":
      return isEn ? "Web Portal" : "بوابة الويب";
    case "manual":
      return isEn ? "Manual Entry" : "إدخال يدوي";
    default:
      return channel ? channel : isEn ? "Unspecified" : "غير محدد";
  }
}
