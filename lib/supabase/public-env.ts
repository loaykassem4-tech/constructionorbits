import { SupabaseConfigError } from "./errors";

/**
 * Resolves public Supabase URL and publishable/anon key.
 * Uses static process.env property access so Next.js inlines NEXT_PUBLIC_* in client bundles,
 * while never referencing any server-only secret keys.
 */
export function getSupabasePublicEnv(): {
  url: string;
  publishableKey: string;
} {
  const publicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const legacyServerUrl =
    typeof window === "undefined" ? process.env.SUPABASE_URL?.trim() : undefined;
  const url = publicUrl || legacyServerUrl;

  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (!url || !publishableKey) {
    throw new SupabaseConfigError(
      "إعدادات الاتصال بالمصادقة وقاعدة البيانات غير مكتملة."
    );
  }

  return { url, publishableKey };
}
