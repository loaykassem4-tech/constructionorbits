"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AUTH_ERROR_MESSAGES_AR } from "@/lib/auth";
import {
  isUserRole,
  sanitizeNextPath,
  type UserRole,
} from "@/lib/permissions";
import { SupabaseConfigError } from "@/lib/supabase/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type AuthErrorKind =
  | "credentials"
  | "rate_limit"
  | "network"
  | "inactive"
  | "validation"
  | "config";

export type SignInActionResult =
  | { ok: true; redirectTo: string }
  | { ok: false; errorKind: AuthErrorKind; message: string };

export type PasswordResetRequestResult =
  | { ok: true; message: string }
  | { ok: false; errorKind: AuthErrorKind; message: string };

export type UpdatePasswordActionResult =
  | { ok: true; redirectTo: string; message: string }
  | { ok: false; errorKind: AuthErrorKind; message: string };

const GENERIC_BAD_CREDENTIALS_AR =
  "البريد الإلكتروني أو كلمة المرور غير صحيحة.";
const RATE_LIMIT_AR =
  "تم تجاوز الحد المسموح للمحاولات. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.";
const NETWORK_ERROR_AR =
  "تعذر الاتصال بخدمة المصادقة حالياً بسبب مشكلة في الشبكة. يرجى المحاولة مرة أخرى.";

function classifySupabaseAuthError(error: {
  message?: string;
  status?: number;
  code?: string;
  name?: string;
}): { kind: "rate_limit" | "network" | "credentials"; message: string } {
  const msg = error.message ?? "";
  const code = error.code ?? "";

  if (
    error.status === 429 ||
    code === "over_request_rate_limit" ||
    code === "over_email_send_rate_limit" ||
    /rate.?limit|too many requests/i.test(msg)
  ) {
    return { kind: "rate_limit", message: RATE_LIMIT_AR };
  }

  if (
    error.name === "AuthRetryableFetchError" ||
    error.status === 0 ||
    /fetch failed|network|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|UND_ERR/i.test(msg)
  ) {
    return { kind: "network", message: NETWORK_ERROR_AR };
  }

  return { kind: "credentials", message: GENERIC_BAD_CREDENTIALS_AR };
}

function resolvePostLoginPath(role: UserRole, rawNext: string | null): string {
  const safeNext = sanitizeNextPath(rawNext, "/");

  if (role === "site_engineer") {
    const blockedPrefixes = ["/projects", "/quotes", "/assistant", "/users"];
    if (
      blockedPrefixes.some(
        (prefix) =>
          safeNext === prefix ||
          safeNext.startsWith(`${prefix}/`) ||
          safeNext.startsWith(`${prefix}?`)
      )
    ) {
      return "/daily-logs";
    }
  }

  return safeNext;
}

export async function signInWithPasswordAction(input: {
  email: string;
  password: string;
  next?: string | null;
}): Promise<SignInActionResult> {
  const email = typeof input?.email === "string" ? input.email.trim() : "";
  const password = typeof input?.password === "string" ? input.password : "";

  if (!email || !password) {
    return {
      ok: false,
      errorKind: "validation",
      message: "يرجى إدخال البريد الإلكتروني وكلمة المرور.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data.user) {
      const classified = classifySupabaseAuthError(
        error ?? { message: "invalid_credentials" }
      );
      return {
        ok: false,
        errorKind: classified.kind,
        message: classified.message,
      };
    }

    // Verify active user_profiles row via the user's own RLS-scoped session
    const { data: profile, error: profileError } = await supabase
      .from("user_profiles")
      .select("id, role, is_active")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profileError || !profile) {
      await supabase.auth.signOut();
      return {
        ok: false,
        errorKind: "inactive",
        message: AUTH_ERROR_MESSAGES_AR.missing_profile,
      };
    }

    if (profile.is_active !== true) {
      await supabase.auth.signOut();
      return {
        ok: false,
        errorKind: "inactive",
        message: AUTH_ERROR_MESSAGES_AR.inactive,
      };
    }

    if (!isUserRole(profile.role)) {
      await supabase.auth.signOut();
      return {
        ok: false,
        errorKind: "inactive",
        message: AUTH_ERROR_MESSAGES_AR.missing_profile,
      };
    }

    const redirectTo = resolvePostLoginPath(profile.role, input.next ?? null);
    return { ok: true, redirectTo };
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return {
        ok: false,
        errorKind: "config",
        message: err.message,
      };
    }
    return {
      ok: false,
      errorKind: "network",
      message: NETWORK_ERROR_AR,
    };
  }
}

async function resolveOriginFromHeaders(): Promise<string> {
  const headerStore = await headers();
  const originHeader = headerStore.get("origin")?.trim();
  if (originHeader) {
    try {
      return new URL(originHeader).origin;
    } catch {
      // Fall through to host header
    }
  }

  const forwardedHost = headerStore.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || headerStore.get("host")?.trim() || "localhost:3000";
  const proto =
    headerStore.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    (host.startsWith("localhost") || host.startsWith("127.0.0.1")
      ? "http"
      : "https");

  return `${proto}://${host}`;
}

export async function requestPasswordResetAction(input: {
  email: string;
}): Promise<PasswordResetRequestResult> {
  const email = typeof input?.email === "string" ? input.email.trim() : "";

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return {
      ok: false,
      errorKind: "validation",
      message: "يرجى إدخال عنوان بريد إلكتروني صالح.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const origin = await resolveOriginFromHeaders();
    const redirectTo = `${origin}/auth/confirm?next=/reset-password`;

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo,
    });

    if (error) {
      const classified = classifySupabaseAuthError(error);
      if (classified.kind === "rate_limit" || classified.kind === "network") {
        return {
          ok: false,
          errorKind: classified.kind,
          message: classified.message,
        };
      }
      // Never reveal whether an email exists in the system
    }

    return {
      ok: true,
      message:
        "إذا كان البريد الإلكتروني مسجلاً في النظام، فقد تم إرسال رابط إعادة تعيين كلمة المرور إليه.",
    };
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return {
        ok: false,
        errorKind: "config",
        message: err.message,
      };
    }
    return {
      ok: false,
      errorKind: "network",
      message: NETWORK_ERROR_AR,
    };
  }
}

export async function updatePasswordAction(input: {
  password: string;
  confirmPassword: string;
}): Promise<UpdatePasswordActionResult> {
  const password = typeof input?.password === "string" ? input.password : "";
  const confirmPassword =
    typeof input?.confirmPassword === "string" ? input.confirmPassword : "";

  if (password.length < 8) {
    return {
      ok: false,
      errorKind: "validation",
      message: "يجب أن تتكون كلمة المرور الجديدة من 8 أحرف على الأقل.",
    };
  }

  if (password !== confirmPassword) {
    return {
      ok: false,
      errorKind: "validation",
      message: "كلمتا المرور غير متطابقتين.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return {
        ok: false,
        errorKind: "credentials",
        message:
          "انتهت صلاحية جلسة استعادة كلمة المرور. يرجى طلب رابط إعادة تعيين جديد.",
      };
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password,
    });

    if (updateError) {
      const classified = classifySupabaseAuthError(updateError);
      if (classified.kind === "rate_limit" || classified.kind === "network") {
        return {
          ok: false,
          errorKind: classified.kind,
          message: classified.message,
        };
      }
      return {
        ok: false,
        errorKind: "validation",
        message:
          "تعذر تحديث كلمة المرور. يرجى اختيار كلمة مرور جديدة ومختلفة عن السابقة.",
      };
    }

    // Check profile to decide whether to enter the dashboard or return to /login
    const { data: profile } = await supabase
      .from("user_profiles")
      .select("role, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (!profile || profile.is_active !== true || !isUserRole(profile.role)) {
      await supabase.auth.signOut();
      return {
        ok: true,
        redirectTo: "/login?reset=success",
        message: "تم تحديث كلمة المرور بنجاح.",
      };
    }

    return {
      ok: true,
      redirectTo: "/",
      message: "تم تحديث كلمة المرور بنجاح.",
    };
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return {
        ok: false,
        errorKind: "config",
        message: err.message,
      };
    }
    return {
      ok: false,
      errorKind: "network",
      message: NETWORK_ERROR_AR,
    };
  }
}

export async function signOutAction(): Promise<never> {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  } catch {
    // Always proceed to /login
  }
  redirect("/login");
}
