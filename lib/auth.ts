import "server-only";
import { cache } from "react";
import { forbidden, redirect } from "next/navigation";
import { NextResponse } from "next/server";
import {
  hasPermission,
  isUserRole,
  sanitizeNextPath,
  shouldRedirectSiteEngineerToDailyLogs,
  type Permission,
  type UserRole,
} from "./permissions";
import { createSupabaseServerClient } from "./supabase/server";

export interface AuthenticatedUserProfile {
  id: string;
  email: string | null;
  full_name: string;
  role: UserRole;
  phone: string | null;
  assigned_project_ids: string[];
  is_active: true;
}

export type CurrentUserProfileResolution =
  | { status: "unauthenticated" }
  | { status: "missing_profile"; authUserId: string; email: string | null }
  | { status: "inactive_profile"; authUserId: string; email: string | null }
  | { status: "active"; profile: AuthenticatedUserProfile };

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

export const AUTH_ERROR_MESSAGES_AR = {
  unauthenticated: "يرجى تسجيل الدخول للمتابعة.",
  inactive:
    "هذا الحساب موقوف حالياً. يرجى التواصل مع مدير النظام لتفعيل الحساب.",
  missing_profile:
    "لم يتم إعداد ملف الصلاحيات لهذا الحساب بعد. يرجى التواصل مع مدير النظام.",
  forbidden: "ليس لديك صلاحية للوصول إلى هذا المورد أو تنفيذ هذا الإجراء.",
} as const;

/**
 * Request-cached lookup of the caller's verified identity + active user_profiles row.
 *
 * Security invariants:
 * - Always calls supabase.auth.getUser() (never getSession()).
 * - Reads role and is_active exclusively from public.user_profiles (never user_metadata).
 * - Validates role against the typed USER_ROLES allowlist (deny by default).
 */
export const getCurrentUserProfile = cache(
  async (): Promise<CurrentUserProfileResolution> => {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { status: "unauthenticated" };
    }

    const { data: row, error: profileError } = await supabase
      .from("user_profiles")
      .select("id, full_name, role, phone, assigned_project_ids, is_active")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError || !row) {
      return {
        status: "missing_profile",
        authUserId: user.id,
        email: user.email ?? null,
      };
    }

    if (row.is_active !== true) {
      return {
        status: "inactive_profile",
        authUserId: user.id,
        email: user.email ?? null,
      };
    }

    if (!isUserRole(row.role)) {
      return {
        status: "missing_profile",
        authUserId: user.id,
        email: user.email ?? null,
      };
    }

    const assignedIds = Array.isArray(row.assigned_project_ids)
      ? row.assigned_project_ids.filter(
          (v): v is string => typeof v === "string"
        )
      : [];

    return {
      status: "active",
      profile: {
        id: row.id,
        email: user.email ?? null,
        full_name:
          typeof row.full_name === "string" && row.full_name.trim()
            ? row.full_name.trim()
            : user.email ?? "مستخدم",
        role: row.role,
        phone: typeof row.phone === "string" ? row.phone : null,
        assigned_project_ids: assignedIds,
        is_active: true,
      },
    };
  }
);

/**
 * Enforces an authenticated, active user profile inside Server Components (Pages/Layouts).
 * - Anonymous -> redirects to /login (preserving safe internal ?next= if provided).
 * - Missing or inactive profile -> redirects to /auth/signout Route Handler (since Server Components
 *   cannot write cookies) which signs out and redirects to /login with an Arabic reason message.
 */
export async function requireUser(options?: {
  nextPath?: string;
}): Promise<AuthenticatedUserProfile> {
  const resolution = await getCurrentUserProfile();

  if (resolution.status === "unauthenticated") {
    const safeNext = options?.nextPath
      ? sanitizeNextPath(options.nextPath, "/")
      : "/";
    if (safeNext && safeNext !== "/") {
      redirect(`/login?next=${encodeURIComponent(safeNext)}`);
    }
    redirect("/login");
  }

  if (resolution.status === "inactive_profile") {
    redirect("/auth/signout?reason=inactive");
  }

  if (resolution.status === "missing_profile") {
    redirect("/auth/signout?reason=missing_profile");
  }

  return resolution.profile;
}

/**
 * Enforces a specific permission inside Server Components (Pages).
 * - site_engineer opening /projects, /quotes, /assistant, or /users is redirected to /daily-logs.
 * - Any other forbidden access triggers HTTP 403 (renders Arabic app/forbidden.tsx).
 */
export async function requirePermission(
  permission: Permission,
  options?: { nextPath?: string }
): Promise<AuthenticatedUserProfile> {
  const profile = await requireUser(options);

  if (!hasPermission(profile.role, permission)) {
    if (shouldRedirectSiteEngineerToDailyLogs(profile.role, permission)) {
      redirect("/daily-logs");
    }
    forbidden();
  }

  return profile;
}

export type ActionAuthResult =
  | { ok: true; profile: AuthenticatedUserProfile }
  | { ok: false; status: 401 | 403; error: string };

/**
 * Enforces a specific permission inside Server Actions ("use server").
 * Because Server Actions can write cookies, missing/inactive profiles are signed out immediately.
 */
export async function requireActionPermission(
  permission: Permission
): Promise<ActionAuthResult> {
  const resolution = await getCurrentUserProfile();

  if (resolution.status === "unauthenticated") {
    return {
      ok: false,
      status: 401,
      error: AUTH_ERROR_MESSAGES_AR.unauthenticated,
    };
  }

  if (resolution.status === "inactive_profile") {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    return {
      ok: false,
      status: 403,
      error: AUTH_ERROR_MESSAGES_AR.inactive,
    };
  }

  if (resolution.status === "missing_profile") {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    return {
      ok: false,
      status: 403,
      error: AUTH_ERROR_MESSAGES_AR.missing_profile,
    };
  }

  if (!hasPermission(resolution.profile.role, permission)) {
    return {
      ok: false,
      status: 403,
      error: AUTH_ERROR_MESSAGES_AR.forbidden,
    };
  }

  return { ok: true, profile: resolution.profile };
}

export type ApiAuthResult =
  | { ok: true; profile: AuthenticatedUserProfile }
  | { ok: false; response: NextResponse };

/**
 * Enforces a specific permission inside API Route Handlers (app/api/**).
 * Always returns 401/403 JSON (never HTML redirects) with private, no-store cache headers.
 */
export async function requireApiPermission(
  permission: Permission
): Promise<ApiAuthResult> {
  const resolution = await getCurrentUserProfile();

  if (resolution.status === "unauthenticated") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: AUTH_ERROR_MESSAGES_AR.unauthenticated },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  if (resolution.status === "inactive_profile") {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    return {
      ok: false,
      response: NextResponse.json(
        { error: AUTH_ERROR_MESSAGES_AR.inactive },
        { status: 403, headers: NO_STORE_HEADERS }
      ),
    };
  }

  if (resolution.status === "missing_profile") {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    return {
      ok: false,
      response: NextResponse.json(
        { error: AUTH_ERROR_MESSAGES_AR.missing_profile },
        { status: 403, headers: NO_STORE_HEADERS }
      ),
    };
  }

  if (!hasPermission(resolution.profile.role, permission)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: AUTH_ERROR_MESSAGES_AR.forbidden },
        { status: 403, headers: NO_STORE_HEADERS }
      ),
    };
  }

  return { ok: true, profile: resolution.profile };
}
