/**
 * Explicit construction trade sequence template & BOQ discipline mapping.
 *
 * Rules:
 * - Single source of truth for the default inter-trade logic sequence:
 *   Earthworks -> Concrete -> Masonry -> MEP -> Plaster -> Finishes.
 * - Maps BOQ `discipline` / `specialty` values via an EXPLICIT lookup table.
 *   Never guesses trade from free-text item descriptions.
 * - Per Phase 10B-0 decision #3:
 *   * `civil` maps to `concrete` by default with `isDefaultedFromCivil: true`
 *     so the preview UI warns the planner and lets them override it to
 *     `earthworks`, `concrete`, `masonry`, or `plaster`.
 *   * `general`, `other`, `null`, or unknown map to `unclassified` (flagged,
 *     outside the default trade template, user-assignable in preview).
 */

import type { Locale } from "./i18n";

export const TRADE_KEYS = [
  "earthworks",
  "concrete",
  "masonry",
  "mep",
  "plaster",
  "finishes",
] as const;

export type TradeKey = (typeof TRADE_KEYS)[number];
export type ScheduleTradeKey = TradeKey | "unclassified";

export const DEFAULT_TRADE_SEQUENCE: ReadonlyArray<TradeKey> = [
  "earthworks",
  "concrete",
  "masonry",
  "mep",
  "plaster",
  "finishes",
];

export const CIVIL_OVERRIDE_OPTIONS: ReadonlyArray<TradeKey> = [
  "earthworks",
  "concrete",
  "masonry",
  "plaster",
];

export const TRADE_LABELS: Readonly<
  Record<ScheduleTradeKey, Readonly<{ ar: string; en: string }>>
> = {
  earthworks: { ar: "أعمال الحفر والردم", en: "Earthworks" },
  concrete: { ar: "الأعمال الخرسانية", en: "Concrete" },
  masonry: { ar: "أعمال المباني والبلوك", en: "Masonry" },
  mep: { ar: "الأعمال الكهروميكانيكية (MEP)", en: "MEP" },
  plaster: { ar: "أعمال اللياسة", en: "Plaster" },
  finishes: { ar: "أعمال التشطيبات", en: "Finishes" },
  unclassified: { ar: "غير مصنّف", en: "Unclassified" },
};

export function getTradeLabel(
  trade: ScheduleTradeKey,
  locale: Locale = "ar"
): string {
  return TRADE_LABELS[trade]?.[locale] ?? TRADE_LABELS.unclassified[locale];
}

/**
 * Explicit lookup table from structured BOQ `discipline` / `specialty` values
 * to the 6 template trade keys. Never guesses from item text.
 */
export const BOQ_DISCIPLINE_TO_TRADE: Readonly<Record<string, TradeKey>> = {
  // Explicit trade names if ever supplied directly
  earthworks: "earthworks",
  concrete: "concrete",
  masonry: "masonry",
  mep: "mep",
  plaster: "plaster",
  finishes: "finishes",

  // Approved 10B-0 mapping for existing BoqDiscipline / MepSpecialty enums
  civil: "concrete", // flagged with isDefaultedFromCivil = true
  mechanical: "mep",
  hvac: "mep",
  electrical: "mep",
  plumbing: "mep",
  fire_fighting: "mep",
  low_current: "mep",
  data: "mep",
  generators: "mep",
  finishing: "finishes",
};

export interface TradeMappingResult {
  trade: ScheduleTradeKey;
  isDefaultedFromCivil: boolean;
  isUnclassified: boolean;
}

/**
 * Maps a BOQ line's structured `discipline` (and fallback `specialty`) using
 * the explicit `BOQ_DISCIPLINE_TO_TRADE` table. Never inspects item text.
 */
export function mapBoqDisciplineToTrade(
  discipline: string | null | undefined,
  specialty?: string | null | undefined
): TradeMappingResult {
  const normDisc = (discipline ?? "").trim().toLowerCase();
  const normSpec = (specialty ?? "").trim().toLowerCase();

  if (normDisc && normDisc in BOQ_DISCIPLINE_TO_TRADE) {
    return {
      trade: BOQ_DISCIPLINE_TO_TRADE[normDisc],
      isDefaultedFromCivil: normDisc === "civil",
      isUnclassified: false,
    };
  }

  if (normSpec && normSpec in BOQ_DISCIPLINE_TO_TRADE) {
    return {
      trade: BOQ_DISCIPLINE_TO_TRADE[normSpec],
      isDefaultedFromCivil: normSpec === "civil",
      isUnclassified: false,
    };
  }

  return {
    trade: "unclassified",
    isDefaultedFromCivil: false,
    isUnclassified: true,
  };
}
