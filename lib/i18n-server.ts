import "server-only";
import { cookies } from "next/headers";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n";

export const LOCALE_COOKIE_NAME = "coc-locale";

/**
 * Reads the active UI locale ("ar" | "en") from the coc-locale cookie on the server.
 * Defaults to "ar" when unset or invalid.
 */
export async function getServerLocale(): Promise<Locale> {
  try {
    const store = await cookies();
    const raw = store.get(LOCALE_COOKIE_NAME)?.value;
    if (raw === "en" || raw === "ar") {
      return raw;
    }
  } catch {
    // Fallback gracefully outside request scope
  }
  return DEFAULT_LOCALE;
}
