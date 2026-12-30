/**
 * Pure, Deterministic Pre-Construction Studio Pricing Engine (Phase 11C-DB).
 *
 * Guarantees:
 * - ZERO floating-point arithmetic (`BigInt` scaled decimal arithmetic only).
 * - Exact half-up rounding (`0.005 -> 0.01`), matching PostgreSQL `round(numeric, 2)`
 *   in `public.compute_precon_pricing(...)`.
 * - Formulas:
 *     D           = sum(round(qty * unit_cost, 2))
 *     Contingency = round(D * contingency_pct / 100, 2)
 *     Overhead    = round(D * overhead_pct / 100, 2)
 *     Profit      = round((D + Contingency + Overhead) * profit_pct / 100, 2)
 *     Subtotal    = D + Contingency + Overhead + Profit
 *     VAT         = round(Subtotal * vat_pct / 100, 2)
 *     Total       = Subtotal + VAT
 */

export const PRECON_STUDY_STATUSES = [
  "intake",
  "clarification",
  "estimation",
  "review",
  "approved",
  "converted",
  "cancelled",
] as const;
export type PreconStudyStatus = (typeof PRECON_STUDY_STATUSES)[number];

export const PRECON_COST_TYPES = [
  "material",
  "labor",
  "equipment",
  "subcontract",
  "other",
] as const;
export type PreconCostType = (typeof PRECON_COST_TYPES)[number];

export const PRECON_BID_OUTCOMES = ["won", "lost", "withdrawn"] as const;
export type PreconBidOutcome = (typeof PRECON_BID_OUTCOMES)[number];

export const PRECON_ASSUMPTION_TYPES = [
  "assumption",
  "limitation",
  "risk",
  "issue",
] as const;
export type PreconAssumptionType = (typeof PRECON_ASSUMPTION_TYPES)[number];

export const PRECON_FINISH_TIERS = ["economy", "standard", "premium"] as const;
export type PreconFinishTier = (typeof PRECON_FINISH_TIERS)[number];

export const PRECON_SCOPE_OPTIONS = [
  "Earthworks",
  "Foundations",
  "Concrete",
  "Masonry",
  "MEP",
  "Finishes",
] as const;

export interface PreconCostItemInput {
  qty: string | number;
  unitCostSar: string | number;
}

export interface PreconPricingOutput {
  /** All monetary amounts returned as exact 2-decimal strings AND safe SAR numbers. */
  directCostSar: string;
  contingencySar: string;
  overheadSar: string;
  profitSar: string;
  subtotalSar: string;
  vatSar: string;
  totalSar: string;
}

/**
 * Parses a non-negative decimal string/number into a scaled BigInt with `scale` fractional digits.
 * Uses pure string manipulation — zero float multiplication.
 */
export function parseDecimalToScaledBigInt(
  value: string | number,
  scale: number
): bigint {
  const raw = typeof value === "number" ? value.toFixed(scale + 2) : String(value).trim();
  if (!raw || raw.startsWith("-")) {
    throw new Error(`INVALID_DECIMAL: expected non-negative decimal, got "${value}"`);
  }
  const match = raw.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) {
    throw new Error(`INVALID_DECIMAL: "${value}"`);
  }
  const intPart = match[1];
  const fracPart = match[2] ?? "";

  if (fracPart.length <= scale) {
    const padded = fracPart.padEnd(scale, "0");
    return BigInt(intPart + padded);
  }

  // Round half-up if extra fractional digits exist
  const kept = fracPart.slice(0, scale);
  const nextDigit = Number(fracPart[scale]);
  let scaled = BigInt(intPart + kept);
  if (nextDigit >= 5) {
    scaled += 1n;
  }
  return scaled;
}

/**
 * Divides non-negative `numerator` by positive `denominator` with exact half-up rounding.
 */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error("INVALID_DENOMINATOR");
  }
  if (numerator <= 0n) return 0n;
  return (numerator * 2n + denominator) / (denominator * 2n);
}

/**
 * Formats a scaled-by-100 BigInt (halalas) to an exact 2-decimal string (e.g. "1265.07").
 */
export function formatHalalas(halalas: bigint): string {
  const negative = halalas < 0n;
  const abs = negative ? -halalas : halalas;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

/**
 * Computes line total = round(qty * unit_cost, 2) using BigInt (scale 4 × scale 4 = scale 8 -> scale 2).
 */
export function computeLineTotalHalalas(item: PreconCostItemInput): bigint {
  const qty4 = parseDecimalToScaledBigInt(item.qty, 4);
  const unit4 = parseDecimalToScaledBigInt(item.unitCostSar, 4);
  // qty4 * unit4 has scale 8; divide by 10^6 with half-up rounding to get scale 2 (halalas)
  return divRoundHalfUp(qty4 * unit4, 1_000_000n);
}

/**
 * Computes exact Pre-Construction Studio pricing from direct cost (or cost items)
 * and percentage parameters, matching `public.compute_precon_pricing` identically.
 */
export function computePreconPricing(params: {
  items?: ReadonlyArray<PreconCostItemInput>;
  directCostSar?: string | number;
  contingencyPct: string | number;
  overheadPct: string | number;
  profitPct: string | number;
  vatPct?: string | number;
}): PreconPricingOutput {
  const dHalalas =
    params.items !== undefined
      ? params.items.reduce((sum, item) => sum + computeLineTotalHalalas(item), 0n)
      : parseDecimalToScaledBigInt(params.directCostSar ?? 0, 2);

  // Percentages parsed at scale 4 (e.g., 15% -> 150000; dividing by 100% = 1_000_000)
  const cPct4 = parseDecimalToScaledBigInt(params.contingencyPct, 4);
  const oPct4 = parseDecimalToScaledBigInt(params.overheadPct, 4);
  const pPct4 = parseDecimalToScaledBigInt(params.profitPct, 4);
  const vPct4 = parseDecimalToScaledBigInt(params.vatPct ?? 15, 4);

  const cHalalas = divRoundHalfUp(dHalalas * cPct4, 1_000_000n);
  const oHalalas = divRoundHalfUp(dHalalas * oPct4, 1_000_000n);
  const profitBase = dHalalas + cHalalas + oHalalas;
  const pHalalas = divRoundHalfUp(profitBase * pPct4, 1_000_000n);
  const subHalalas = profitBase + pHalalas;
  const vatHalalas = divRoundHalfUp(subHalalas * vPct4, 1_000_000n);
  const totalHalalas = subHalalas + vatHalalas;

  return {
    directCostSar: formatHalalas(dHalalas),
    contingencySar: formatHalalas(cHalalas),
    overheadSar: formatHalalas(oHalalas),
    profitSar: formatHalalas(pHalalas),
    subtotalSar: formatHalalas(subHalalas),
    vatSar: formatHalalas(vatHalalas),
    totalSar: formatHalalas(totalHalalas),
  };
}

export function isPreconStudyFrozen(status: PreconStudyStatus): boolean {
  return (
    status === "review" ||
    status === "approved" ||
    status === "converted" ||
    status === "cancelled"
  );
}
