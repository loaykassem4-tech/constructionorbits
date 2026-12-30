import { describe, expect, it } from "vitest";
import {
  canRoleUploadEntityAttachments,
  getCategoriesForEntity,
} from "@/lib/attachment-types";
import { canRoleViewEntityAttachments } from "@/lib/attachments";
import {
  hasPermission,
  shouldRedirectSiteEngineerToDailyLogs,
  type Permission,
  type UserRole,
} from "@/lib/permissions";

const ALL_ROLES: readonly UserRole[] = [
  "admin",
  "pm",
  "tech_office",
  "finance",
  "procurement",
  "site_engineer",
];

describe("Phase 11D — RBAC & Financial Leak Matrix Audit", () => {
  it("enforces complete Phase 11 role x permission pass/fail matrix", () => {
    const matrix: Record<Permission, readonly UserRole[]> = {
      "overview:view": ALL_ROLES,
      "overview:full": ["admin", "pm", "tech_office", "finance", "procurement"],
      "overview:site_metrics": ALL_ROLES,
      "projects:read": ["admin", "pm", "tech_office", "finance", "procurement"],
      "projects:write": ["admin", "pm", "tech_office"],
      "projects:create": ["admin", "pm", "tech_office"],
      "boq:import": ["admin", "pm", "tech_office"],
      "financial:read": ["admin", "pm", "tech_office", "finance", "procurement"],
      "costing:read": ["admin", "pm", "tech_office", "finance"],
      "costing:write": ["admin", "pm", "tech_office"],
      "ipc:create": ["admin", "pm", "tech_office", "finance"],
      "ipc:approve": ["admin", "pm"],
      "ipc:pay": ["admin", "finance"],
      "change_orders:create": ["admin", "pm", "tech_office"],
      "change_orders:approve": ["admin", "pm"],
      "actual_costs:write": ["admin", "pm", "finance"],
      "procurement:write": ["admin", "pm", "tech_office", "procurement"],
      "workforce:read": ["admin", "pm", "finance"],
      "workforce:write": ["admin", "pm", "finance"],
      "custodies:read": ["admin", "pm", "finance"],
      "custodies:write": ["admin", "pm", "finance"],
      "daily_logs:read": ALL_ROLES,
      "daily_logs:create_own": ["site_engineer"],
      "daily_logs:submit_own": ["site_engineer"],
      "daily_logs:submit_unowned": ["admin", "pm", "tech_office"],
      "daily_logs:approve": ["admin", "pm", "tech_office"],
      "daily_logs:simulate_webhook": ["admin", "pm", "tech_office"],
      "inspections:read": ALL_ROLES,
      "inspections:write": ["admin", "pm", "tech_office", "site_engineer"],
      "inspections:decide": ["admin", "pm", "tech_office"],
      "submittals:read": ALL_ROLES,
      "submittals:write": ["admin", "pm", "tech_office"],
      "submittals:decide": ["admin", "pm", "tech_office"],
      "precon:read": ["admin", "pm", "tech_office"],
      "precon:write": ["admin", "pm", "tech_office"],
      "precon:approve": ["admin", "pm"],
      "delays:read": ALL_ROLES,
      "delays:write": ["admin", "pm", "tech_office", "site_engineer"],
      "delays:submit_eot": ["admin", "pm", "tech_office"],
      "po:read": ["admin", "pm", "tech_office", "finance", "procurement"],
      "po:write": ["admin", "pm", "procurement"],
      "po:approve": ["admin", "pm"],
      "grn:read": ALL_ROLES,
      "grn:write": ["admin", "pm", "procurement", "site_engineer"],
      "supplier_invoice:read": ["admin", "pm", "tech_office", "finance", "procurement"],
      "supplier_invoice:write": ["admin", "finance", "procurement"],
      "supplier_invoice:approve": ["admin", "pm"],
      "supplier_invoice:pay": ["admin", "finance"],
      "supplier_invoice:void": ["admin"],
      "subcontract:read": ["admin", "pm", "tech_office", "finance", "procurement"],
      "subcontract:write": ["admin", "pm", "tech_office"],
      "subcontract:approve": ["admin", "pm"],
      "subcontract:finance": ["admin", "finance"],
      "subcontract:opening_approve": ["admin"],
      "subcontractors:manage": ["admin", "pm", "finance"],
      "subcontractors:ledger": ["admin", "pm", "finance"],
      "print:purchase_order": ["admin", "pm", "procurement", "finance"],
      "print:subcontract_ipc": ["admin", "pm", "finance"],
      "guarantee:read": ["admin", "pm", "tech_office", "finance", "procurement"],
      "guarantee:write": ["admin", "pm", "finance"],
      "guarantee:company_manage": ["admin", "finance"],
      "guarantee:close": ["admin", "finance"],
      "quotes:read": ["admin", "pm", "tech_office", "finance", "procurement"],
      "quotes:write": ["admin", "pm", "tech_office"],
      "assistant:use": ["admin", "pm", "tech_office", "finance"],
      "users:manage": ["admin"],
    };

    for (const [perm, allowed] of Object.entries(matrix) as Array<
      [Permission, readonly UserRole[]]
    >) {
      for (const role of ALL_ROLES) {
        expect(
          hasPermission(role, perm),
          `Expected role=${role} perm=${perm} to be ${allowed.includes(role)}`
        ).toBe(allowed.includes(role));
      }
    }
  });

  it("blocks site_engineer from ALL cost, ledger, pricing, PO/IPC print, and Pre-Construction Studio resources", () => {
    const blockedPerms: Permission[] = [
      "financial:read",
      "costing:read",
      "costing:write",
      "ipc:create",
      "ipc:approve",
      "ipc:pay",
      "subcontract:read",
      "subcontractors:manage",
      "subcontractors:ledger",
      "print:purchase_order",
      "print:subcontract_ipc",
      "po:read",
      "supplier_invoice:read",
      "guarantee:read",
      "precon:read",
      "precon:write",
      "precon:approve",
      "submittals:write",
      "submittals:decide",
      "quotes:read",
      "assistant:use",
    ];

    for (const perm of blockedPerms) {
      expect(hasPermission("site_engineer", perm)).toBe(false);
    }

    const redirectPerms: Permission[] = [
      "financial:read",
      "subcontract:read",
      "subcontractors:manage",
      "subcontractors:ledger",
      "print:purchase_order",
      "print:subcontract_ipc",
      "po:read",
      "supplier_invoice:read",
      "guarantee:read",
      "precon:read",
      "precon:write",
      "precon:approve",
      "quotes:read",
      "assistant:use",
    ];
    for (const perm of redirectPerms) {
      expect(shouldRedirectSiteEngineerToDailyLogs("site_engineer", perm)).toBe(true);
    }

    // Attachments isolation for site_engineer
    expect(canRoleViewEntityAttachments("site_engineer", "precon_study")).toBe(false);
    expect(canRoleUploadEntityAttachments("site_engineer", "precon_study")).toBe(false);
    expect(canRoleUploadEntityAttachments("site_engineer", "submittal_revision")).toBe(false);
    expect(canRoleViewEntityAttachments("site_engineer", "subcontractor_ipc")).toBe(false);
    expect(canRoleViewEntityAttachments("site_engineer", "purchase_order")).toBe(false);
    expect(getCategoriesForEntity("submittal_revision", "site_engineer")).not.toContain(
      "signed_consultant_form"
    );
    expect(getCategoriesForEntity("project_delay", "site_engineer")).not.toContain(
      "financial_claim_doc"
    );
  });

  it("blocks finance and procurement from Pre-Construction Studio & Subcontractor Ledger leaks", () => {
    for (const role of ["finance", "procurement"] as const) {
      expect(hasPermission(role, "precon:read")).toBe(false);
      expect(hasPermission(role, "precon:write")).toBe(false);
      expect(hasPermission(role, "precon:approve")).toBe(false);
      expect(canRoleViewEntityAttachments(role, "precon_study")).toBe(false);
      expect(canRoleUploadEntityAttachments(role, "precon_study")).toBe(false);
    }

    // procurement cannot view subcontractor ledger or print subcontractor IPC
    expect(hasPermission("procurement", "subcontractors:ledger")).toBe(false);
    expect(hasPermission("procurement", "subcontractors:manage")).toBe(false);
    expect(hasPermission("procurement", "print:subcontract_ipc")).toBe(false);
    // procurement CAN print PO
    expect(hasPermission("procurement", "print:purchase_order")).toBe(true);

    // tech_office cannot view subcontractor master/ledger or print PO/SC IPC
    expect(hasPermission("tech_office", "subcontractors:ledger")).toBe(false);
    expect(hasPermission("tech_office", "subcontractors:manage")).toBe(false);
    expect(hasPermission("tech_office", "print:purchase_order")).toBe(false);
    expect(hasPermission("tech_office", "print:subcontract_ipc")).toBe(false);
  });
});
