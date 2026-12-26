/**
 * Direct Supabase Per-Role RLS & Atomic Concurrent Approval Integration Suite
 *
 * Calls Supabase DIRECTLY using real JWT tokens per role (never trusting UI or Next.js layer).
 *
 * Safety Gate:
 *   Hard Rule: "Never run migrations on production yourself."
 *   To execute against a migrated staging/target Supabase project, run:
 *     RUN_SUPABASE_INTEGRATION_TESTS=1 node --env-file=.env.local ./node_modules/vitest/vitest.mjs run tests/supabase-rls.integration.test.ts
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserRole } from "@/lib/permissions";

const shouldRun = process.env.RUN_SUPABASE_INTEGRATION_TESTS === "1";

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
  process.env.SUPABASE_URL?.trim() ||
  "";
const publishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
  "";
const secretKey =
  process.env.SUPABASE_SECRET_KEY?.trim() ||
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
  "";

interface EphemeralUser {
  id: string;
  email: string;
  password: string;
  role: UserRole;
  isActive: boolean;
  client: SupabaseClient;
}

describe.skipIf(!shouldRun)(
  "Supabase Direct RLS & Atomic Approval Integration Tests (Per Role)",
  () => {
    let adminService: SupabaseClient;
    let anonClient: SupabaseClient;
    const createdUsers = new Map<string, EphemeralUser>();
    const createdLogIds: string[] = [];
    let testProjectId: string | null = null;
    const runTag = `rls-test-${Date.now()}`;

    async function spawnTestUser(
      key: string,
      role: UserRole,
      isActive = true
    ): Promise<EphemeralUser> {
      const email = `${runTag}-${key}@example.com`;
      const password = `TestPass!${Date.now()}#Aa`;

      const { data: created, error: createErr } =
        await adminService.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
        });
      if (createErr || !created.user) {
        throw new Error(`Failed creating test user ${key}: ${createErr?.message}`);
      }

      const { error: profileErr } = await adminService
        .from("user_profiles")
        .upsert({
          id: created.user.id,
          full_name: `Test ${key}`,
          role,
          is_active: isActive,
        });
      if (profileErr) {
        throw new Error(`Failed creating profile ${key}: ${profileErr.message}`);
      }

      const userClient = createClient(supabaseUrl, publishableKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });

      const { error: signInErr } = await userClient.auth.signInWithPassword({
        email,
        password,
      });
      if (signInErr) {
        throw new Error(`Failed signing in ${key}: ${signInErr.message}`);
      }

      const entry: EphemeralUser = {
        id: created.user.id,
        email,
        password,
        role,
        isActive,
        client: userClient,
      };
      createdUsers.set(key, entry);
      return entry;
    }

    beforeAll(async () => {
      if (!supabaseUrl || !publishableKey || !secretKey) {
        throw new Error(
          "Missing NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or ANON), or SUPABASE_SECRET_KEY (or SERVICE_ROLE)."
        );
      }

      adminService = createClient(supabaseUrl, secretKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });

      anonClient = createClient(supabaseUrl, publishableKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });

      const { data: existingProj } = await adminService
        .from("projects")
        .select("id")
        .limit(1)
        .maybeSingle();
      testProjectId = existingProj?.id ?? null;

      await spawnTestUser("admin", "admin", true);
      await spawnTestUser("pm", "pm", true);
      await spawnTestUser("tech_office", "tech_office", true);
      await spawnTestUser("finance", "finance", true);
      await spawnTestUser("procurement", "procurement", true);
      await spawnTestUser("site_engineer", "site_engineer", true);
      await spawnTestUser("inactive_pm", "pm", false);
    });

    afterAll(async () => {
      if (!adminService) return;

      for (const logId of createdLogIds) {
        await adminService.from("site_daily_logs").delete().eq("id", logId);
      }

      for (const u of createdUsers.values()) {
        await adminService.from("user_profiles").delete().eq("id", u.id);
        await adminService.auth.admin.deleteUser(u.id);
      }
    });

    it("rejects anonymous direct reads/writes across tables and RPCs", async () => {
      const tables = [
        "user_profiles",
        "audit_logs",
        "site_daily_logs",
        "boq_items",
        "actual_costs",
        "quotes",
        "quote_audit_reports",
        "v_project_evm_summary",
        "v_boq_item_control",
      ];

      for (const tbl of tables) {
        const { data, error } = await anonClient.from(tbl).select("*").limit(5);
        expect(error !== null || (data?.length ?? 0) === 0).toBe(true);
      }

      const { error: rpcErr } = await anonClient.rpc(
        "approve_or_reject_daily_log",
        {
          log_id: "00000000-0000-0000-0000-000000000001",
          decision: "approved",
          reason: null,
        }
      );
      expect(rpcErr).not.toBeNull();
    });

    it("rejects inactive users even when holding a valid signed JWT", async () => {
      const inactive = createdUsers.get("inactive_pm")!;

      for (const tbl of [
        "projects",
        "boq_items",
        "actual_costs",
        "site_daily_logs",
        "quotes",
        "v_project_evm_summary",
      ]) {
        const { data } = await inactive.client.from(tbl).select("*").limit(5);
        expect(data ?? []).toEqual([]);
      }
    });

    it("blocks site_engineer from reading cost/financial tables & views, changing own role, approving logs, or writing audit_logs", async () => {
      const se = createdUsers.get("site_engineer")!;

      // 1) Cannot read any cost/financial tables or EVM views
      for (const costSource of [
        "boq_items",
        "actual_costs",
        "project_activities",
        "quotes",
        "quote_items",
        "quote_audit_reports",
        "v_project_evm_summary",
        "v_boq_item_control",
        "audit_logs",
      ]) {
        const { data } = await se.client.from(costSource).select("*").limit(5);
        expect(data ?? []).toEqual([]);
      }

      // 2) Cannot escalate own role or change is_active on user_profiles
      const { error: roleUpdateErr } = await se.client
        .from("user_profiles")
        .update({ role: "admin" })
        .eq("id", se.id);
      const { data: ownProfile } = await se.client
        .from("user_profiles")
        .select("role")
        .eq("id", se.id)
        .single();
      expect(roleUpdateErr !== null || ownProfile?.role === "site_engineer").toBe(
        true
      );
      expect(ownProfile?.role).toBe("site_engineer");

      // 3) Cannot write to audit_logs
      const { error: auditInsertErr } = await se.client
        .from("audit_logs")
        .insert({
          table_name: "site_daily_logs",
          record_id: se.id,
          action: "forged_entry",
        });
      expect(auditInsertErr).not.toBeNull();

      // 4) Can create own draft, edit own draft, submit own draft — and CANNOT approve
      const { data: insertedDraft, error: draftErr } = await se.client
        .from("site_daily_logs")
        .insert({
          project_id: testProjectId,
          log_date: "2026-12-26",
          executed_qty: 10,
          labor_count: 5,
          notes: `[${runTag}] مسودة مهندس الموقع`,
          source_channel: "web",
          status: "draft",
          created_by: se.id,
        })
        .select("id, status")
        .single();

      expect(draftErr).toBeNull();
      expect(insertedDraft?.status).toBe("draft");
      createdLogIds.push(insertedDraft!.id);

      // Cannot directly set status = 'approved' via UPDATE
      const { error: directApproveErr } = await se.client
        .from("site_daily_logs")
        .update({ status: "approved" })
        .eq("id", insertedDraft!.id);
      expect(directApproveErr).not.toBeNull();

      // Submit own draft
      const { error: submitErr } = await se.client.rpc("submit_daily_log", {
        log_id: insertedDraft!.id,
      });
      expect(submitErr).toBeNull();

      // Cannot call approve_or_reject_daily_log as site_engineer
      const { error: rpcApproveErr } = await se.client.rpc(
        "approve_or_reject_daily_log",
        {
          log_id: insertedDraft!.id,
          decision: "approved",
          reason: null,
        }
      );
      expect(rpcApproveErr).not.toBeNull();
    });

    it("enforces atomic single-winner decision + single audit_logs row under concurrent approval race", async () => {
      const se = createdUsers.get("site_engineer")!;
      const pm = createdUsers.get("pm")!;
      const tech = createdUsers.get("tech_office")!;
      const admin = createdUsers.get("admin")!;

      // Create & submit a fresh daily log owned by site_engineer (project_id: null so no BOQ requirement blocks generic RPC call)
      const { data: submittedLog, error: createErr } = await se.client
        .from("site_daily_logs")
        .insert({
          project_id: null,
          log_date: "2026-12-26",
          executed_qty: 12,
          labor_count: 8,
          notes: `[${runTag}] اختبار التزامن`,
          source_channel: "web",
          status: "submitted",
          created_by: se.id,
        })
        .select("id")
        .single();

      expect(createErr).toBeNull();
      const targetLogId = submittedLog!.id;
      createdLogIds.push(targetLogId);

      // Fire TWO concurrent decisions simultaneously (PM approving + Tech Office rejecting WITH reason)
      const [resA, resB] = await Promise.all([
        pm.client.rpc("approve_or_reject_daily_log", {
          log_id: targetLogId,
          decision: "approved",
          reason: null,
        }),
        tech.client.rpc("approve_or_reject_daily_log", {
          log_id: targetLogId,
          decision: "rejected",
          reason: "رفض متزامن للاختبار",
        }),
      ]);

      const successes = [resA, resB].filter((r) => r.error === null);
      const failures = [resA, resB].filter((r) => r.error !== null);

      expect(successes.length).toBe(1);
      expect(failures.length).toBe(1);
      expect(failures[0].error?.message).toContain("INVALID_STATUS");

      // Admin reads audit_logs and verifies EXACTLY ONE decision audit row exists for targetLogId
      const { data: auditRows, error: auditReadErr } = await admin.client
        .from("audit_logs")
        .select("id, action, actor_id, actor_role, table_name, record_id")
        .eq("table_name", "site_daily_logs")
        .eq("record_id", targetLogId)
        .in("action", ["daily_log_approved", "daily_log_rejected"]);

      expect(auditReadErr).toBeNull();
      expect(auditRows?.length).toBe(1);
    });
  }
);
