import { describe, expect, it } from "vitest";
import {
  getAttachmentLockMode,
  getCategoriesForEntity,
} from "@/lib/attachment-types";
import {
  canRoleUploadEntityAttachments,
  canRoleViewEntityAttachments,
  isAllowedCategoryForEntity,
} from "@/lib/attachments";
import {
  hasPermission,
  shouldRedirectSiteEngineerToDailyLogs,
} from "@/lib/permissions";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";
import {
  getDeductionTypeLabel,
  getSubcontractIpcStatusLabel,
  getSubcontractStatusLabel,
  getSvoStatusLabel,
} from "@/lib/subcontracts";

describe("Phase 9B — Subcontractor Contracts, Variations & IPCs", () => {
  it("enforces zero subcontract access for site_engineer across all permissions", () => {
    expect(hasPermission("site_engineer", "subcontract:read")).toBe(false);
    expect(hasPermission("site_engineer", "subcontract:write")).toBe(false);
    expect(hasPermission("site_engineer", "subcontract:approve")).toBe(false);
    expect(hasPermission("site_engineer", "subcontract:finance")).toBe(false);
    expect(hasPermission("site_engineer", "subcontract:opening_approve")).toBe(false);
    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "subcontract:read")
    ).toBe(true);
  });

  it("enforces exact subcontract role matrix for the other 5 roles", () => {
    // Read: admin, pm, tech_office, finance, procurement
    for (const role of ["admin", "pm", "tech_office", "finance", "procurement"] as const) {
      expect(hasPermission(role, "subcontract:read")).toBe(true);
    }
    // Write (draft/submit): admin, pm, tech_office
    expect(hasPermission("admin", "subcontract:write")).toBe(true);
    expect(hasPermission("pm", "subcontract:write")).toBe(true);
    expect(hasPermission("tech_office", "subcontract:write")).toBe(true);
    expect(hasPermission("finance", "subcontract:write")).toBe(false);
    expect(hasPermission("procurement", "subcontract:write")).toBe(false);

    // Approve & void: admin, pm
    expect(hasPermission("admin", "subcontract:approve")).toBe(true);
    expect(hasPermission("pm", "subcontract:approve")).toBe(true);
    expect(hasPermission("tech_office", "subcontract:approve")).toBe(false);

    // Advance, pay, retention release: admin, finance
    expect(hasPermission("admin", "subcontract:finance")).toBe(true);
    expect(hasPermission("finance", "subcontract:finance")).toBe(true);
    expect(hasPermission("pm", "subcontract:finance")).toBe(false);

    // Opening balance approval: admin only
    expect(hasPermission("admin", "subcontract:opening_approve")).toBe(true);
    expect(hasPermission("pm", "subcontract:opening_approve")).toBe(false);
  });

  it("enforces attachment rules and zero site_engineer access for subcontract entities", () => {
    expect(canRoleViewEntityAttachments("site_engineer", "subcontractor_ipc")).toBe(false);
    expect(canRoleViewEntityAttachments("site_engineer", "subcontract_variation")).toBe(false);
    expect(canRoleUploadEntityAttachments("site_engineer", "subcontractor_ipc")).toBe(false);
    expect(canRoleUploadEntityAttachments("tech_office", "subcontractor_ipc")).toBe(true);
    expect(canRoleUploadEntityAttachments("tech_office", "subcontract_variation")).toBe(true);

    expect(getCategoriesForEntity("subcontractor_ipc")).toContain("measurement_sheet");
    expect(getCategoriesForEntity("subcontract_variation")).toContain("approval");
    expect(isAllowedCategoryForEntity("subcontractor_ipc", "measurement_sheet")).toBe(true);

    expect(getAttachmentLockMode("subcontractor_ipc", "draft")).toBe("writable");
    expect(getAttachmentLockMode("subcontractor_ipc", "submitted")).toBe("add_only");
    expect(getAttachmentLockMode("subcontractor_ipc", "approved")).toBe("locked");
    expect(getAttachmentLockMode("subcontract_variation", "approved")).toBe("locked");
  });

  it("maps Phase 9B RPC error codes and provides bilingual AR/EN labels", () => {
    expect(
      mapRpcErrorToArabic({
        message: "CUMULATIVE_BELOW_PREVIOUS: الكمية التراكمية أقل من السابقة",
      })
    ).toContain("التراكمية");
    expect(
      mapRpcErrorToArabic({
        message: "BOQ_LINE_NOT_IN_LATEST_VERSION: بند جدول الكميات غير موجود",
      })
    ).toContain("جدول الكميات");
    expect(
      mapRpcErrorToArabic({
        message: "IPC_EVIDENCE_REQUIRED: يتطلب اعتماد مستخلص مقاول الباطن",
      })
    ).toContain("مستخلص");

    expect(getSubcontractStatusLabel("active", "en")).toBe("Active");
    expect(getSubcontractStatusLabel("active", "ar")).toBe("نشط");
    expect(getSubcontractIpcStatusLabel("voided", "en")).toBe("Voided");
    expect(getSvoStatusLabel("approved", "en")).toBe("Approved");
    expect(getDeductionTypeLabel("price_reduction", "en")).toContain("pre-VAT");
  });
});
