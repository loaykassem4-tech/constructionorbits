#!/usr/bin/env node
/**
 * One-time bootstrap script to create or promote the first active Admin user
 * in Construction Orbits (كونستراكشن أوربتس).
 *
 * Usage:
 *   ADMIN_EMAIL="admin@company.sa" \
 *   ADMIN_PASSWORD="StrongPassword123!" \
 *   ADMIN_FULL_NAME="مدير النظام" \
 *   node --env-file=.env.local scripts/bootstrap-first-admin.mjs
 *
 * Equivalent SQL (if the Auth user was already created in Supabase Dashboard -> Authentication -> Users):
 *   INSERT INTO public.user_profiles (id, full_name, role, is_active)
 *   VALUES ('<AUTH_USER_UUID>', 'مدير النظام', 'admin', true)
 *   ON CONFLICT (id) DO UPDATE
 *     SET full_name = EXCLUDED.full_name,
 *         role = 'admin',
 *         is_active = true,
 *         updated_at = now();
 */

import { createClient } from "@supabase/supabase-js";

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
  process.env.SUPABASE_URL?.trim();
const secretKey =
  process.env.SUPABASE_SECRET_KEY?.trim() ||
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD;
const adminFullName = process.env.ADMIN_FULL_NAME?.trim() || "مدير النظام";

if (!supabaseUrl || !secretKey) {
  console.error(
    "Missing NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)."
  );
  process.exit(1);
}

if (!adminEmail || !adminPassword || adminPassword.length < 8) {
  console.error(
    "Usage: Set ADMIN_EMAIL and ADMIN_PASSWORD (min 8 chars), optionally ADMIN_FULL_NAME, then run:\n" +
      "  node --env-file=.env.local scripts/bootstrap-first-admin.mjs"
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, secretKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
});

async function main() {
  const { count: existingAdmins, error: countErr } = await supabase
    .from("user_profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "admin")
    .eq("is_active", true);

  if (countErr) {
    console.error("Failed checking existing admins:", countErr.message);
    process.exit(1);
  }

  if ((existingAdmins ?? 0) > 0 && process.env.FORCE_BOOTSTRAP_ADMIN !== "1") {
    console.error(
      `Refusing to run: ${existingAdmins} active admin(s) already exist. Manage users via /users (or set FORCE_BOOTSTRAP_ADMIN=1 if recovering access).`
    );
    process.exit(1);
  }

  // Check if Auth user already exists
  const { data: usersPage, error: listErr } = await supabase.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });

  if (listErr) {
    console.error("Failed listing auth users:", listErr.message);
    process.exit(1);
  }

  let authUser = usersPage.users.find(
    (u) => u.email?.toLowerCase() === adminEmail
  );

  if (!authUser) {
    const { data: created, error: createErr } =
      await supabase.auth.admin.createUser({
        email: adminEmail,
        password: adminPassword,
        email_confirm: true,
      });

    if (createErr || !created.user) {
      console.error("Failed creating auth user:", createErr?.message);
      process.exit(1);
    }
    authUser = created.user;
    console.log(`Created Supabase Auth user: ${authUser.id} (${adminEmail})`);
  } else {
    const { error: updateAuthErr } = await supabase.auth.admin.updateUserById(
      authUser.id,
      {
        password: adminPassword,
        email_confirm: true,
      }
    );
    if (updateAuthErr) {
      console.error("Failed updating existing auth user:", updateAuthErr.message);
      process.exit(1);
    }
    console.log(`Updated existing Supabase Auth user: ${authUser.id} (${adminEmail})`);
  }

  const { data: oldProfile } = await supabase
    .from("user_profiles")
    .select("*")
    .eq("id", authUser.id)
    .maybeSingle();

  const { data: newProfile, error: upsertErr } = await supabase
    .from("user_profiles")
    .upsert(
      {
        id: authUser.id,
        full_name: adminFullName,
        role: "admin",
        is_active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    )
    .select("*")
    .single();

  if (upsertErr) {
    console.error("Failed upserting user_profiles row:", upsertErr.message);
    process.exit(1);
  }

  const { error: auditErr } = await supabase.from("audit_logs").insert({
    table_name: "user_profiles",
    record_id: authUser.id,
    action: "bootstrap_first_admin",
    actor_id: authUser.id,
    actor_role: "admin",
    changed_by: authUser.id,
    old_data: oldProfile ?? null,
    new_data: newProfile,
  });

  if (auditErr) {
    console.warn("Warning: profile created, but audit_logs insert failed:", auditErr.message);
  }

  console.log("First admin bootstrap complete:", {
    id: newProfile.id,
    email: adminEmail,
    full_name: newProfile.full_name,
    role: newProfile.role,
    is_active: newProfile.is_active,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
