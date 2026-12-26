import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getSupabasePublicEnv } from "./public-env";

/**
 * Request-scoped Supabase server client bound to the caller's session cookies.
 * Enforces Row-Level Security (RLS) as the authenticated user.
 */
export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const { url, publishableKey } = getSupabasePublicEnv();
  const cookieStore = await cookies();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot write cookies during render.
          // proxy.ts refreshes session cookies on every request, and
          // Route Handlers / Server Actions write cookies on mutations/sign-out.
        }
      },
    },
  });
}
