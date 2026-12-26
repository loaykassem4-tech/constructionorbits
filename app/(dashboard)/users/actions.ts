"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { wouldRemoveLastActiveAdmin } from "@/lib/admin-users";
import { requireActionPermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { isUserRole, ROLE_LABELS_AR, type UserRole } from "@/lib/permissions";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export interface UserManagementActionResult {
  ok: boolean;
  message: string;
}

async function resolveOriginFromHeaders(): Promise<string> {
  const headerStore = await headers();
  const originHeader = headerStore.get("origin")?.trim();
  if (originHeader) {
    try {
      return new URL(originHeader).origin;
    } catch {
      // Fall through
    }
  }
  const forwardedHost = headerStore
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const host =
    forwardedHost || headerStore.get("host")?.trim() || "localhost:3000";
  const proto =
    headerStore.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    (host.startsWith("localhost") || host.startsWith("127.0.0.1")
      ? "http"
      : "https");
  return `${proto}://${host}`;
}

async function countActiveAdmins(
  supabaseAdmin: ReturnType<typeof createSupabaseAdminClient>
): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from("user_profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "admin")
    .eq("is_active", true);

  if (error) {
    throw new Error("Failed counting active admins");
  }
  return count ?? 0;
}

export async function inviteUserAction(input: {
  email: string;
  fullName: string;
  role: string;
  phone?: string;
}): Promise<UserManagementActionResult> {
  const auth = await requireActionPermission("users:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  const email =
    typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  const fullName =
    typeof input?.fullName === "string" ? input.fullName.trim() : "";
  const phone =
    typeof input?.phone === "string" && input.phone.trim()
      ? input.phone.trim()
      : null;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: "يرجى إدخال بريد إلكتروني صالح." };
  }

  if (!fullName || fullName.length < 2) {
    return { ok: false, message: "يرجى إدخال الاسم الكامل للمستخدم." };
  }

  if (!isUserRole(input?.role)) {
    return { ok: false, message: "الدور الوظيفي المحدد غير صالح." };
  }

  const role: UserRole = input.role;

  try {
    const supabaseAdmin = createSupabaseAdminClient();
    const origin = await resolveOriginFromHeaders();
    const redirectTo = `${origin}/auth/confirm?next=/reset-password`;

    // Invite user via Supabase Auth (never put role inside user_metadata)
    const { data: inviteData, error: inviteError } =
      await supabaseAdmin.auth.admin.inviteUserByEmail(email, {
        redirectTo,
      });

    let targetUserId: string | null = inviteData?.user?.id ?? null;

    if (inviteError) {
      // Check if Auth user already exists without a profile
      const { data: existingList } = await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      const existingAuth = existingList?.users.find(
        (u) => u.email?.toLowerCase() === email
      );

      if (!existingAuth) {
        return {
          ok: false,
          message:
            "تعذر إرسال دعوة البريد الإلكتروني. تحقق من إعدادات البريد في Supabase وحاول مرة أخرى.",
        };
      }

      const { data: existingProfile } = await supabaseAdmin
        .from("user_profiles")
        .select("id")
        .eq("id", existingAuth.id)
        .maybeSingle();

      if (existingProfile) {
        return {
          ok: false,
          message: "هذا البريد الإلكتروني مسجل بالفعل في النظام.",
        };
      }

      targetUserId = existingAuth.id;
    }

    if (!targetUserId) {
      return {
        ok: false,
        message: "تعذر إنشاء حساب المستخدم حالياً.",
      };
    }

    const { data: newProfile, error: profileError } = await supabaseAdmin
      .from("user_profiles")
      .upsert(
        {
          id: targetUserId,
          full_name: fullName,
          role,
          phone,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      )
      .select("*")
      .single();

    if (profileError || !newProfile) {
      return {
        ok: false,
        message: "تم إنشاء الحساب ولكن تعذر حفظ ملف الصلاحيات.",
      };
    }

    await supabaseAdmin.from("audit_logs").insert({
      table_name: "user_profiles",
      record_id: targetUserId,
      action: "user_invited",
      actor_id: auth.profile.id,
      actor_role: auth.profile.role,
      changed_by: auth.profile.id,
      old_data: null,
      new_data: {
        ...newProfile,
        email,
      },
    });

    revalidatePath("/users");

    return {
      ok: true,
      message: `تمت دعوة «${fullName}» بدور «${ROLE_LABELS_AR[role]}» وإرسال رابط التفعيل إلى ${email}.`,
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء دعوة المستخدم.",
    };
  }
}

export async function changeUserRoleAction(input: {
  targetUserId: string;
  newRole: string;
}): Promise<UserManagementActionResult> {
  const auth = await requireActionPermission("users:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  const targetUserId =
    typeof input?.targetUserId === "string" ? input.targetUserId.trim() : "";
  if (!isValidUuid(targetUserId)) {
    return { ok: false, message: "معرف المستخدم غير صالح." };
  }

  if (!isUserRole(input?.newRole)) {
    return { ok: false, message: "الدور الوظيفي الجديد غير صالح." };
  }

  const newRole: UserRole = input.newRole;

  try {
    const supabaseAdmin = createSupabaseAdminClient();

    const { data: existingProfile, error: fetchErr } = await supabaseAdmin
      .from("user_profiles")
      .select("*")
      .eq("id", targetUserId)
      .maybeSingle();

    if (fetchErr) {
      return {
        ok: false,
        message: "تعذر قراءة بيانات المستخدم الحالية.",
      };
    }

    const currentRole = existingProfile?.role ?? null;
    const currentIsActive = existingProfile ? Boolean(existingProfile.is_active) : true;

    if (existingProfile && currentRole === newRole) {
      return {
        ok: true,
        message: "لم يتغير الدور الوظيفي للمستخدم.",
      };
    }

    const activeAdminCount = await countActiveAdmins(supabaseAdmin);

    if (
      wouldRemoveLastActiveAdmin({
        currentRole,
        currentIsActive,
        nextRole: newRole,
        nextIsActive: currentIsActive,
        activeAdminCount,
      })
    ) {
      return {
        ok: false,
        message:
          "لا يمكن تغيير دور آخر مدير نظام نشط في المنصة؛ يجب تعيين مدير نظام آخر أولاً.",
      };
    }

    const { data: updatedProfile, error: updateErr } = existingProfile
      ? await supabaseAdmin
          .from("user_profiles")
          .update({
            role: newRole,
            updated_at: new Date().toISOString(),
          })
          .eq("id", targetUserId)
          .select("*")
          .single()
      : await supabaseAdmin
          .from("user_profiles")
          .insert({
            id: targetUserId,
            full_name: "مستخدم",
            role: newRole,
            is_active: true,
          })
          .select("*")
          .single();

    if (updateErr || !updatedProfile) {
      return {
        ok: false,
        message: "تعذر تحديث الدور الوظيفي للمستخدم.",
      };
    }

    await supabaseAdmin.from("audit_logs").insert({
      table_name: "user_profiles",
      record_id: targetUserId,
      action: "user_role_changed",
      actor_id: auth.profile.id,
      actor_role: auth.profile.role,
      changed_by: auth.profile.id,
      old_data: existingProfile ?? null,
      new_data: updatedProfile,
    });

    revalidatePath("/users");

    return {
      ok: true,
      message: `تم تغيير الدور الوظيفي إلى «${ROLE_LABELS_AR[newRole]}» وتسجيله في سجل التدقيق.`,
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء تغيير الدور الوظيفي.",
    };
  }
}

export async function setUserActiveStatusAction(input: {
  targetUserId: string;
  nextIsActive: boolean;
}): Promise<UserManagementActionResult> {
  const auth = await requireActionPermission("users:manage");
  if (!auth.ok) {
    return { ok: false, message: auth.error };
  }

  const targetUserId =
    typeof input?.targetUserId === "string" ? input.targetUserId.trim() : "";
  if (!isValidUuid(targetUserId) || typeof input?.nextIsActive !== "boolean") {
    return { ok: false, message: "بيانات تحديث حالة الحساب غير صالحة." };
  }

  if (targetUserId === auth.profile.id && input.nextIsActive === false) {
    return {
      ok: false,
      message: "لا يمكنك إيقاف حسابك الشخصي أثناء تسجيل الدخول.",
    };
  }

  try {
    const supabaseAdmin = createSupabaseAdminClient();

    const { data: existingProfile, error: fetchErr } = await supabaseAdmin
      .from("user_profiles")
      .select("*")
      .eq("id", targetUserId)
      .maybeSingle();

    if (fetchErr || !existingProfile) {
      return {
        ok: false,
        message:
          "تعذر العثور على ملف المستخدم. يرجى تعيين دور وظيفي له أولاً.",
      };
    }

    const currentRole = isUserRole(existingProfile.role)
      ? existingProfile.role
      : "site_engineer";
    const currentIsActive = Boolean(existingProfile.is_active);

    if (currentIsActive === input.nextIsActive) {
      return {
        ok: true,
        message: "حالة الحساب مطابقة بالفعل.",
      };
    }

    const activeAdminCount = await countActiveAdmins(supabaseAdmin);

    if (
      wouldRemoveLastActiveAdmin({
        currentRole: existingProfile.role,
        currentIsActive,
        nextRole: currentRole,
        nextIsActive: input.nextIsActive,
        activeAdminCount,
      })
    ) {
      return {
        ok: false,
        message: "لا يمكن إيقاف آخر مدير نظام نشط في المنصة.",
      };
    }

    const { data: updatedProfile, error: updateErr } = await supabaseAdmin
      .from("user_profiles")
      .update({
        is_active: input.nextIsActive,
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetUserId)
      .select("*")
      .single();

    if (updateErr || !updatedProfile) {
      return {
        ok: false,
        message: "تعذر تحديث حالة الحساب حالياً.",
      };
    }

    // Sync ban_duration in Supabase Auth so deactivated tokens cannot refresh
    await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
      ban_duration: input.nextIsActive ? "none" : "876000h",
    });

    await supabaseAdmin.from("audit_logs").insert({
      table_name: "user_profiles",
      record_id: targetUserId,
      action: input.nextIsActive ? "user_activated" : "user_deactivated",
      actor_id: auth.profile.id,
      actor_role: auth.profile.role,
      changed_by: auth.profile.id,
      old_data: existingProfile,
      new_data: updatedProfile,
    });

    revalidatePath("/users");

    return {
      ok: true,
      message: input.nextIsActive
        ? "تم تفعيل الحساب وتسجيل العملية في سجل التدقيق."
        : "تم إيقاف الحساب فوراً وتسجيل العملية في سجل التدقيق.",
    };
  } catch {
    return {
      ok: false,
      message: "حدث خطأ غير متوقع أثناء تحديث حالة الحساب.",
    };
  }
}
