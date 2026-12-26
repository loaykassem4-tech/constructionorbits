import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { sanitizeNextPath } from "@/lib/permissions";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const VALID_OTP_TYPES: ReadonlySet<EmailOtpType> = new Set([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

function isEmailOtpType(value: string | null): value is EmailOtpType {
  return value !== null && (VALID_OTP_TYPES as ReadonlySet<string>).has(value);
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const code = searchParams.get("code");
  const rawNext = searchParams.get("next");

  const defaultTarget =
    rawType === "recovery" || rawType === "invite" ? "/reset-password" : "/";
  const safeTarget =
    rawNext === "/reset-password"
      ? "/reset-password"
      : sanitizeNextPath(rawNext, defaultTarget);

  const supabase = await createSupabaseServerClient();

  if (tokenHash && isEmailOtpType(rawType)) {
    const { error } = await supabase.auth.verifyOtp({
      type: rawType,
      token_hash: tokenHash,
    });

    if (!error) {
      const targetUrl = request.nextUrl.clone();
      targetUrl.pathname = safeTarget.split("?")[0] || "/";
      targetUrl.search = safeTarget.includes("?")
        ? `?${safeTarget.split("?")[1]}`
        : "";
      const response = NextResponse.redirect(targetUrl);
      response.headers.set("Cache-Control", "private, no-store, max-age=0");
      return response;
    }
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const targetUrl = request.nextUrl.clone();
      targetUrl.pathname = safeTarget.split("?")[0] || "/";
      targetUrl.search = safeTarget.includes("?")
        ? `?${safeTarget.split("?")[1]}`
        : "";
      const response = NextResponse.redirect(targetUrl);
      response.headers.set("Cache-Control", "private, no-store, max-age=0");
      return response;
    }
  }

  const invalidUrl = request.nextUrl.clone();
  invalidUrl.pathname = "/login";
  invalidUrl.search = "?reason=invalid_link";
  const response = NextResponse.redirect(invalidUrl);
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
}
