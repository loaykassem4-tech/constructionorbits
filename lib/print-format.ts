import { RIYADH_TIMEZONE } from "./format";
import type { Locale } from "./i18n";

/**
 * Formats a date string/Date as Gregorian with Latin numerals in Asia/Riyadh.
 * Returns "—" for missing or invalid values.
 */
export function formatPrintDate(
  value: string | Date | null | undefined,
  locale: Locale = "ar"
): string {
  if (!value) return "—";
  const date =
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())
      ? new Date(`${value.trim()}T12:00:00+03:00`)
      : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  const tag =
    locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB-u-ca-gregory-nu-latn";
  return new Intl.DateTimeFormat(tag, {
    timeZone: RIYADH_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Formats a timestamp as Gregorian date + time with Latin numerals in Asia/Riyadh.
 */
export function formatPrintDateTime(
  value: string | Date | null | undefined,
  locale: Locale = "ar"
): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  const tag =
    locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB-u-ca-gregory-nu-latn";
  return new Intl.DateTimeFormat(tag, {
    timeZone: RIYADH_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

/**
 * Safe currency formatter for print reports.
 * Never returns 0, NaN, or Infinity for missing values — always "—".
 */
export function formatPrintSAR(
  value: number | string | null | undefined,
  locale: Locale = "ar"
): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return "—";

  const tag =
    locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-US-u-ca-gregory-nu-latn";
  return new Intl.NumberFormat(tag, {
    style: "currency",
    currency: "SAR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatPrintNumber(
  value: number | string | null | undefined,
  maxFractionDigits = 2
): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return "—";

  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits,
  }).format(num);
}

export function formatPrintIndex(
  value: number | string | null | undefined
): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return "—";
  return num.toFixed(2);
}

/**
 * Clean typed integration slots for future `lib/or-engine.ts` outputs.
 * Per Phase 0 decision #1: until Optimization Engine exists, these remain null
 * and render "—" / "N/A" with a translated pending note.
 */
export interface WhatIfStressTestSlot {
  scenarioLabel?: string;
  stressedProfitSar: number | null;
  stressedMarginPct: number | null;
  materialDeltaPct: number;
  productivityDeltaPct: number;
}

export interface CashflowDeficitSlot {
  peakDeficitSar: number | null;
  peakDeficitMonth: string | null;
  basisLabel?: string;
}

/**
 * Safe EAC calculation helper: returns null if BAC or CPI is missing / <= 0.
 * Never returns 0, NaN, or Infinity.
 */
export function safeEacDisplay(
  bac: number | null | undefined,
  cpi: number | null | undefined
): number | null {
  if (
    typeof bac !== "number" ||
    !Number.isFinite(bac) ||
    bac <= 0 ||
    typeof cpi !== "number" ||
    !Number.isFinite(cpi) ||
    cpi <= 0
  ) {
    return null;
  }
  const eac = bac / cpi;
  return Number.isFinite(eac) ? eac : null;
}
