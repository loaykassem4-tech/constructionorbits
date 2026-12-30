import { describe, expect, it } from "vitest";
import {
  getAttachmentLockMode,
  canRoleSoftDeleteAttachment,
} from "@/lib/attachment-types";
import {
  buildExpiredGuaranteesHref,
  canRoleCloseGuarantee,
  canRoleManageCompanyInsurance,
  canRoleManageProjectGuarantee,
  canRoleUploadGuaranteeAttachment,
  canonicalizeInstitution,
  computeApgCoverage,
  computeGuaranteeKpis,
  computeGuaranteeStatus,
} from "@/lib/guarantees";
import {
  hasPermission,
  shouldRedirectSiteEngineerToDailyLogs,
} from "@/lib/permissions";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";

describe("Phase 9C — Bank Guarantees & Insurance", () => {
  const TODAY = "2026-12-30";

  it("enforces the full role matrix (pm blocked on release/claim/cancel/company manage)", () => {
    // site_engineer: ZERO access
    expect(hasPermission("site_engineer", "guarantee:read")).toBe(false);
    expect(hasPermission("site_engineer", "guarantee:write")).toBe(false);
    expect(hasPermission("site_engineer", "guarantee:company_manage")).toBe(false);
    expect(hasPermission("site_engineer", "guarantee:close")).toBe(false);
    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "guarantee:read")
    ).toBe(true);
    expect(canRoleUploadGuaranteeAttachment("site_engineer", false)).toBe(false);
    expect(canRoleUploadGuaranteeAttachment("site_engineer", true)).toBe(false);

    // admin & finance: full access
    for (const role of ["admin", "finance"] as const) {
      expect(hasPermission(role, "guarantee:read")).toBe(true);
      expect(hasPermission(role, "guarantee:write")).toBe(true);
      expect(hasPermission(role, "guarantee:company_manage")).toBe(true);
      expect(hasPermission(role, "guarantee:close")).toBe(true);
      expect(canRoleManageProjectGuarantee(role)).toBe(true);
      expect(canRoleManageCompanyInsurance(role)).toBe(true);
      expect(canRoleCloseGuarantee(role)).toBe(true);
      expect(canRoleUploadGuaranteeAttachment(role, false)).toBe(true);
      expect(canRoleUploadGuaranteeAttachment(role, true)).toBe(true);
    }

    // pm: project-level manage & upload only; BLOCKED on company manage & release/claim/cancel
    expect(hasPermission("pm", "guarantee:read")).toBe(true);
    expect(hasPermission("pm", "guarantee:write")).toBe(true);
    expect(hasPermission("pm", "guarantee:company_manage")).toBe(false);
    expect(hasPermission("pm", "guarantee:close")).toBe(false);
    expect(canRoleManageProjectGuarantee("pm")).toBe(true);
    expect(canRoleManageCompanyInsurance("pm")).toBe(false);
    expect(canRoleCloseGuarantee("pm")).toBe(false);
    expect(canRoleUploadGuaranteeAttachment("pm", false)).toBe(true);
    expect(canRoleUploadGuaranteeAttachment("pm", true)).toBe(false);

    // procurement & tech_office: read-only
    for (const role of ["procurement", "tech_office"] as const) {
      expect(hasPermission(role, "guarantee:read")).toBe(true);
      expect(hasPermission(role, "guarantee:write")).toBe(false);
      expect(hasPermission(role, "guarantee:company_manage")).toBe(false);
      expect(hasPermission(role, "guarantee:close")).toBe(false);
      expect(canRoleUploadGuaranteeAttachment(role, false)).toBe(false);
      expect(canRoleUploadGuaranteeAttachment(role, true)).toBe(false);
    }
  });

  it("computes status & severity boundaries accurately at -1, 0, 15, 16, 30, 31, 60, 61 days", () => {
    expect(computeGuaranteeStatus("active", "2026-12-29", TODAY)).toEqual({
      status: "expired",
      daysRemaining: -1,
      severity: "critical",
    });
    expect(computeGuaranteeStatus("active", "2026-12-30", TODAY)).toEqual({
      status: "expiring_soon",
      daysRemaining: 0,
      severity: "critical",
    });
    expect(computeGuaranteeStatus("active", "2027-01-14", TODAY)).toEqual({
      status: "expiring_soon",
      daysRemaining: 15,
      severity: "critical",
    });
    expect(computeGuaranteeStatus("active", "2027-01-15", TODAY)).toEqual({
      status: "expiring_soon",
      daysRemaining: 16,
      severity: "warning",
    });
    expect(computeGuaranteeStatus("active", "2027-01-29", TODAY)).toEqual({
      status: "expiring_soon",
      daysRemaining: 30,
      severity: "warning",
    });
    expect(computeGuaranteeStatus("active", "2027-01-30", TODAY)).toEqual({
      status: "expiring_soon",
      daysRemaining: 31,
      severity: "info",
    });
    expect(computeGuaranteeStatus("active", "2027-02-28", TODAY)).toEqual({
      status: "expiring_soon",
      daysRemaining: 60,
      severity: "info",
    });
    expect(computeGuaranteeStatus("active", "2027-03-01", TODAY)).toEqual({
      status: "active",
      daysRemaining: 61,
      severity: null,
    });
    // Closed statuses pass through unchanged
    expect(computeGuaranteeStatus("released", "2026-12-01", TODAY).status).toBe(
      "released"
    );
    expect(computeGuaranteeStatus("superseded", "2026-12-01", TODAY).status).toBe(
      "superseded"
    );
  });

  it("canonicalizes AR and EN institution names/aliases to the same stored value", () => {
    expect(canonicalizeInstitution("مصرف الراجحي", "bank_guarantee")).toBe(
      "Al Rajhi Bank"
    );
    expect(canonicalizeInstitution("  alrajhi  ", "bank_guarantee")).toBe(
      "Al Rajhi Bank"
    );
    expect(canonicalizeInstitution("البنك الأهلي السعودي", "bank_guarantee")).toBe(
      "SNB"
    );
    expect(canonicalizeInstitution("التعاونية للتأمين", "insurance")).toBe(
      "Tawuniya"
    );
    expect(canonicalizeInstitution("بوبا", "insurance")).toBe("Bupa Arabia");
    expect(canonicalizeInstitution("  Custom Bank  ", "bank_guarantee")).toBe(
      "Custom Bank"
    );
  });

  it("keeps KPI money totals separate and excludes expired active records", () => {
    const kpis = computeGuaranteeKpis(
      [
        {
          record_type: "bank_guarantee",
          direction: "issued_to_client",
          project_id: "p1",
          amount_sar: 500000,
          status: "active",
          expiry_date: "2027-06-01",
        },
        {
          record_type: "bank_guarantee",
          direction: "issued_to_client",
          project_id: "p1",
          amount_sar: 99999,
          status: "active",
          expiry_date: "2026-12-29", // expired -> excluded from money total
        },
        {
          record_type: "bank_guarantee",
          direction: "received_from_subcontractor",
          project_id: "p1",
          amount_sar: 200000,
          status: "active",
          expiry_date: "2027-01-10", // expiring soon
        },
        {
          record_type: "insurance",
          direction: null,
          project_id: null,
          amount_sar: 1000000,
          status: "active",
          expiry_date: "2027-05-01",
        },
      ],
      TODAY
    );

    expect(kpis.issuedToClientSar).toBe(500000);
    expect(kpis.receivedFromSubSar).toBe(200000);
    expect(kpis.insuranceCoverSar).toBe(1000000);
    expect(kpis.expiredCount).toBe(1);
    expect(kpis.expiringSoonCount).toBe(1);
    expect(kpis.activeCompanyPoliciesCount).toBe(1);
  });

  it("builds expired guarantee radar links matching scope", () => {
    expect(buildExpiredGuaranteesHref(true)).toBe("/guarantees?status=expired");
    expect(buildExpiredGuaranteesHref(false)).toBe(
      "/guarantees?status=expired&scope=project"
    );
  });

  it("computes APG coverage shortfall (none, partial, full, expired guarantee)", () => {
    const base = {
      record_type: "bank_guarantee" as const,
      direction: "received_from_subcontractor" as const,
      category: "advance_payment" as const,
      subcontract_id: "sc-1",
      status: "active" as const,
    };

    // None
    expect(computeApgCoverage([], "sc-1", 50000, 20000, TODAY)).toMatchObject({
      requiredSar: 70000,
      coveredSar: 0,
      shortfallSar: 70000,
      hasShortfall: true,
    });

    // Partial
    expect(
      computeApgCoverage(
        [{ ...base, amount_sar: 40000, expiry_date: "2027-02-01" }],
        "sc-1",
        50000,
        20000,
        TODAY
      )
    ).toMatchObject({
      requiredSar: 70000,
      coveredSar: 40000,
      shortfallSar: 30000,
      hasShortfall: true,
    });

    // Full
    expect(
      computeApgCoverage(
        [{ ...base, amount_sar: 70000, expiry_date: TODAY }],
        "sc-1",
        50000,
        20000,
        TODAY
      )
    ).toMatchObject({
      requiredSar: 70000,
      coveredSar: 70000,
      shortfallSar: 0,
      hasShortfall: false,
    });

    // Expired guarantee ignored
    expect(
      computeApgCoverage(
        [{ ...base, amount_sar: 100000, expiry_date: "2026-12-29" }],
        "sc-1",
        50000,
        0,
        TODAY
      )
    ).toMatchObject({
      coveredSar: 0,
      shortfallSar: 50000,
      hasShortfall: true,
    });
  });

  it("treats guarantee attachments as add-only when active and locked when closed", () => {
    expect(getAttachmentLockMode("guarantee_insurance", "active")).toBe(
      "add_only"
    );
    expect(getAttachmentLockMode("guarantee_insurance", "released")).toBe(
      "locked"
    );
    expect(
      canRoleSoftDeleteAttachment({
        role: "admin",
        currentUserId: "u1",
        uploadedBy: "u1",
        entityType: "guarantee_insurance",
        entityStatus: "active",
        canUpload: true,
      })
    ).toBe(false);
  });

  it("maps Phase 9C RPC error codes cleanly", () => {
    expect(
      mapRpcErrorToArabic("DUPLICATE_GUARANTEE_REF: رقم المرجع مسجل مسبقاً")
    ).toBe("رقم المرجع مسجل مسبقاً");
    expect(
      mapRpcErrorToArabic("CLAIM_EXCEEDS_AMOUNT: مبلغ المطالبة يتجاوز قيمة الضمان")
    ).toBe("مبلغ المطالبة يتجاوز قيمة الضمان");
    expect(
      mapRpcErrorToArabic("COMPANY_LEVEL_INSURANCE_ONLY: الضمانات البنكية يجب أن تكون مرتبطة بمشروع")
    ).toBe("الضمانات البنكية يجب أن تكون مرتبطة بمشروع");
  });
});
