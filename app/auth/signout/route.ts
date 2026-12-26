import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ALLOWED_REASONS = new Set(["inactive", "missing_profile"]);

async function performSignOut(request: NextRequest) {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  } catch {
    // Proceed to redirect even if signOut encounters a transient error
  }

  const reason = request.nextUrl.searchParams.get("reason");
  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  if (reason && ALLOWED_REASONS.has(reason)) {
    loginUrl.searchParams.set("reason", reason);
  }

  const response = NextResponse.redirect(loginUrl, { status: 303 });
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
}

/**
 * Used when a Server Component detects a missing or inactive user_profiles row
 * (since Server Components cannot write cookies during render).
 */
export async function GET(request: NextRequest) {
  return performSignOut(request);
}

export async function POST(request: NextRequest) {
  return performSignOut(request);
}
