import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SupabaseConfigError } from "./errors";

/**
 * Privileged server-only Supabase client using SUPABASE_SECRET_KEY
 * (falling back to legacy SUPABASE_SERVICE_ROLE_KEY during transition).
 *
 * STRICT RULE: Use ONLY for admin user management (/users) and verified machine webhooks.
 * Never use for user-facing reads, daily log queries, financial views, or assistant queries.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    process.env.SUPABASE_URL?.trim();
  const secretKey =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !secretKey) {
    throw new SupabaseConfigError(
      "مفتاح الإدارة السري على الخادم غير مهيأ حالياً."
    );
  }

  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
