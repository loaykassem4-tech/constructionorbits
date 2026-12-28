/**
 * Single source of truth for the external WhatsApp Agent link (wa.me).
 * Strictly contains the phone number only — NEVER appends project or user data.
 */

export const DEFAULT_WHATSAPP_NUMBER = "966530632233";

function sanitizePhoneNumber(raw: string | undefined): string {
  const digits = (raw ?? "").replace(/\D+/g, "");
  return digits.length >= 8 ? digits : DEFAULT_WHATSAPP_NUMBER;
}

export const WHATSAPP_NUMBER = sanitizePhoneNumber(
  process.env.NEXT_PUBLIC_WHATSAPP_NUMBER
);

export const WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}`;
