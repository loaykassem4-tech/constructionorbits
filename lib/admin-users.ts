import "server-only";
import type { AuthenticatedUserProfile } from "./auth";
import { hasPermission, isUserRole, type UserRole } from "./permissions";
import { createSupabaseAdminClient } from "./supabase/admin";
import type { ManagedUserRow } from "./types";

interface ProfileDbRow {
  id: string;
  full_name: string;
  role: string;
  phone: string | null;
  is_active: boolean;
  created_at: string | null;
}

/**
 * Lists all users by combining auth.users (for email & last_sign_in_at)
 * with public.user_profiles (the authoritative source for role & is_active).
 *
 * Uses createSupabaseAdminClient() strictly on the server after verifying users:manage.
 */
export async function listManagedUsers(
  caller: AuthenticatedUserProfile
): Promise<{
  users: ManagedUserRow[];
  activeAdminCount: number;
  error?: string;
}> {
  if (!hasPermission(caller.role, "users:manage")) {
    throw new Error("Forbidden: caller lacks users:manage permission");
  }

  try {
    const supabaseAdmin = createSupabaseAdminClient();

    const [authUsersRes, profilesRes] = await Promise.all([
      supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
      supabaseAdmin
        .from("user_profiles")
        .select("id, full_name, role, phone, is_active, created_at")
        .order("created_at", { ascending: false }),
    ]);

    if (authUsersRes.error || profilesRes.error) {
      throw new Error("Failed loading managed users");
    }

    const profilesMap = new Map<string, ProfileDbRow>();
    for (const row of (profilesRes.data ?? []) as ProfileDbRow[]) {
      profilesMap.set(row.id, row);
    }

    const seenIds = new Set<string>();
    const merged: ManagedUserRow[] = [];

    for (const authUser of authUsersRes.data.users) {
      seenIds.add(authUser.id);
      const profile = profilesMap.get(authUser.id);
      const validRole: UserRole | null =
        profile && isUserRole(profile.role) ? profile.role : null;

      merged.push({
        id: authUser.id,
        email: authUser.email ?? null,
        full_name:
          profile?.full_name?.trim() || authUser.email || "مستخدم بدون ملف",
        role: validRole,
        raw_role: profile?.role ?? null,
        phone: profile?.phone ?? null,
        is_active: profile ? Boolean(profile.is_active) : false,
        has_profile: Boolean(profile),
        created_at: profile?.created_at ?? authUser.created_at ?? null,
        last_sign_in_at: authUser.last_sign_in_at ?? null,
      });
    }

    // Include any orphan user_profiles rows that might not appear on page 1 of auth.users
    for (const profile of profilesMap.values()) {
      if (seenIds.has(profile.id)) continue;
      merged.push({
        id: profile.id,
        email: null,
        full_name: profile.full_name,
        role: isUserRole(profile.role) ? profile.role : null,
        raw_role: profile.role,
        phone: profile.phone,
        is_active: Boolean(profile.is_active),
        has_profile: true,
        created_at: profile.created_at,
        last_sign_in_at: null,
      });
    }

    merged.sort((a, b) => {
      const ta = a.created_at ? Date.parse(a.created_at) : 0;
      const tb = b.created_at ? Date.parse(b.created_at) : 0;
      return tb - ta;
    });

    const activeAdminCount = merged.filter(
      (u) => u.role === "admin" && u.is_active
    ).length;

    return {
      users: merged,
      activeAdminCount,
    };
  } catch {
    return {
      users: [],
      activeAdminCount: 0,
      error: "تعذر تحميل قائمة المستخدمين حالياً. يرجى المحاولة مرة أخرى.",
    };
  }
}

/**
 * Pure helper (also unit-tested) that rejects any mutation that would leave
 * zero active admins in the system.
 */
export function wouldRemoveLastActiveAdmin(params: {
  currentRole: string | null;
  currentIsActive: boolean;
  nextRole: UserRole;
  nextIsActive: boolean;
  activeAdminCount: number;
}): boolean {
  const wasActiveAdmin =
    params.currentRole === "admin" && params.currentIsActive === true;
  const staysActiveAdmin =
    params.nextRole === "admin" && params.nextIsActive === true;

  if (!wasActiveAdmin || staysActiveAdmin) {
    return false;
  }

  return params.activeAdminCount <= 1;
}
