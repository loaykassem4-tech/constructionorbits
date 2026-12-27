/**
 * Numeric input normalization and validation helpers for Arabic/English UI forms.
 *
 * Accepts:
 * - ASCII digits (0-9)
 * - Arabic-Indic digits (٠-٩, U+0660..U+0669)
 * - Eastern Arabic-Indic / Persian digits (۰-۹, U+06F0..U+06F9)
 * - Arabic decimal separator (٫, U+066B) -> "."
 * - Strips grouping separators (ASCII comma ",", Arabic thousands separator "٬", spaces, underscores)
 */

const ARABIC_INDIC_ZERO = 0x0660;
const EASTERN_ARABIC_INDIC_ZERO = 0x06f0;

export function normalizeNumericString(raw: string): string {
  let out = "";
  for (const ch of raw.trim()) {
    const code = ch.charCodeAt(0);
    if (code >= ARABIC_INDIC_ZERO && code <= ARABIC_INDIC_ZERO + 9) {
      out += String(code - ARABIC_INDIC_ZERO);
    } else if (
      code >= EASTERN_ARABIC_INDIC_ZERO &&
      code <= EASTERN_ARABIC_INDIC_ZERO + 9
    ) {
      out += String(code - EASTERN_ARABIC_INDIC_ZERO);
    } else if (ch === "\u066B") {
      // Arabic decimal separator ٫
      out += ".";
    } else if (ch === "\u066C" || ch === "," || ch === " " || ch === "_") {
      // Grouping separators / whitespace — strip
      continue;
    } else if (ch === "\u2212" || ch === "\u2013") {
      // Unicode minus / en-dash
      out += "-";
    } else {
      out += ch;
    }
  }
  return out;
}

export type ParseNumericResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

export interface ParseNonNegativeNumberOptions {
  /** Field label in Arabic used in error messages */
  fieldLabel: string;
  /** If true, empty string resolves to 0 instead of returning an error */
  allowEmptyAsZero?: boolean;
  /** Maximum allowed value (inclusive) */
  max?: number;
  /** If true, require an integer */
  integer?: boolean;
  /** If true, require strictly > 0 */
  strictlyPositive?: boolean;
}

const STRICT_NUMERIC_REGEX = /^-?(?:\d+\.?\d*|\.\d+)$/;

/**
 * Normalizes and parses a non-negative number from user input (string or number).
 * Rejects NaN, Infinity, malformed strings, and negative amounts.
 */
export function parseNonNegativeNumber(
  raw: string | number | null | undefined,
  options: ParseNonNegativeNumberOptions
): ParseNumericResult {
  const { fieldLabel, allowEmptyAsZero = false, max, integer = false, strictlyPositive = false } =
    options;

  if (raw === null || raw === undefined) {
    if (allowEmptyAsZero) {
      return { ok: true, value: 0 };
    }
    return { ok: false, error: `يرجى إدخال قيمة صالحة لحقل ${fieldLabel}.` };
  }

  let num: number;
  if (typeof raw === "number") {
    num = raw;
  } else {
    const normalized = normalizeNumericString(raw);
    if (normalized === "") {
      if (allowEmptyAsZero) {
        return { ok: true, value: 0 };
      }
      return { ok: false, error: `يرجى إدخال قيمة صالحة لحقل ${fieldLabel}.` };
    }
    if (!STRICT_NUMERIC_REGEX.test(normalized)) {
      return {
        ok: false,
        error: `قيمة ${fieldLabel} يجب أن تكون رقماً صالحاً.`,
      };
    }
    num = Number(normalized);
  }

  if (!Number.isFinite(num)) {
    return {
      ok: false,
      error: `قيمة ${fieldLabel} يجب أن تكون رقماً صالحاً.`,
    };
  }

  if (num < 0) {
    return {
      ok: false,
      error: `قيمة ${fieldLabel} لا يمكن أن تكون سالبة.`,
    };
  }

  if (strictlyPositive && num <= 0) {
    return {
      ok: false,
      error: `قيمة ${fieldLabel} يجب أن تكون أكبر من صفر.`,
    };
  }

  if (integer && !Number.isInteger(num)) {
    return {
      ok: false,
      error: `قيمة ${fieldLabel} يجب أن تكون عدداً صحيحاً.`,
    };
  }

  if (max !== undefined && num > max) {
    return {
      ok: false,
      error: `قيمة ${fieldLabel} يجب ألا تتجاوز ${max}.`,
    };
  }

  return { ok: true, value: num };
}
