import { describe, expect, it } from "vitest";
import { wouldRemoveLastActiveAdmin } from "@/lib/admin-users";
import {
  getPermittedNavItems,
  hasPermission,
  isUserRole,
  PERMISSIONS,
  ROLE_LABELS_AR,
  sanitizeNextPath,
  shouldRedirectSiteEngineerToDailyLogs,
  USER_ROLES,
  type Permission,
  type UserRole,
} from "@/lib/permissions";

describe("RBAC Permission Matrix (lib/permissions.ts)", () => {
  it("defines the exact 6 roles and Arabic role badge labels", () => {
    expect(USER_ROLES).toEqual([
      "admin",
      "pm",
      "tech_office",
      "finance",
      "procurement",
      "site_engineer",
    ]);

    expect(ROLE_LABELS_AR).toEqual({
      admin: "مدير النظام",
      pm: "مدير المشروع",
      tech_office: "المكتب الفني",
      site_engineer: "مهندس الموقع",
      finance: "المالية",
      procurement: "المشتريات",
    });
  });

  it("denies unknown, empty, or null roles by default", () => {
    const invalidRoles = [null, undefined, "", "owner", "superadmin", "guest", "ADMIN"];
    for (const badRole of invalidRoles) {
      expect(isUserRole(badRole)).toBe(false);
      for (const perm of PERMISSIONS) {
        expect(hasPermission(badRole, perm)).toBe(false);
      }
    }
  });

  const expectedMatrix: Record<UserRole, readonly Permission[]> = {
    admin: [
      "overview:view",
      "overview:full",
      "overview:site_metrics",
      "projects:read",
      "projects:write",
      "projects:create",
      "boq:import",
      "financial:read",
      "costing:read",
      "costing:write",
      "ipc:create",
      "ipc:approve",
      "ipc:pay",
      "change_orders:create",
      "change_orders:approve",
      "actual_costs:write",
      "procurement:write",
      "workforce:read",
      "workforce:write",
      "custodies:read",
      "custodies:write",
      "daily_logs:read",
      "daily_logs:approve",
      "daily_logs:submit_unowned",
      "daily_logs:simulate_webhook",
      "inspections:read",
      "inspections:write",
      "inspections:decide",
      "submittals:read",
      "submittals:write",
      "submittals:decide",
      "precon:read",
      "precon:write",
      "precon:approve",
      "delays:read",
      "delays:write",
      "delays:submit_eot",
      "po:read",
      "po:write",
      "po:approve",
      "grn:read",
      "grn:write",
      "supplier_invoice:read",
      "supplier_invoice:write",
      "supplier_invoice:approve",
      "supplier_invoice:pay",
      "supplier_invoice:void",
      "subcontract:read",
      "subcontract:write",
      "subcontract:approve",
      "subcontract:finance",
      "subcontract:opening_approve",
      "subcontractors:manage",
      "subcontractors:ledger",
      "print:purchase_order",
      "print:subcontract_ipc",
      "guarantee:read",
      "guarantee:write",
      "guarantee:company_manage",
      "guarantee:close",
      "quotes:read",
      "quotes:write",
      "assistant:use",
      "users:manage",
    ],
    pm: [
      "overview:view",
      "overview:full",
      "overview:site_metrics",
      "projects:read",
      "projects:write",
      "projects:create",
      "boq:import",
      "financial:read",
      "costing:read",
      "costing:write",
      "ipc:create",
      "ipc:approve",
      "change_orders:create",
      "change_orders:approve",
      "actual_costs:write",
      "procurement:write",
      "workforce:read",
      "workforce:write",
      "custodies:read",
      "custodies:write",
      "daily_logs:read",
      "daily_logs:approve",
      "daily_logs:submit_unowned",
      "daily_logs:simulate_webhook",
      "inspections:read",
      "inspections:write",
      "inspections:decide",
      "submittals:read",
      "submittals:write",
      "submittals:decide",
      "precon:read",
      "precon:write",
      "precon:approve",
      "delays:read",
      "delays:write",
      "delays:submit_eot",
      "po:read",
      "po:write",
      "po:approve",
      "grn:read",
      "grn:write",
      "supplier_invoice:read",
      "supplier_invoice:approve",
      "subcontract:read",
      "subcontract:write",
      "subcontract:approve",
      "subcontractors:manage",
      "subcontractors:ledger",
      "print:purchase_order",
      "print:subcontract_ipc",
      "guarantee:read",
      "guarantee:write",
      "quotes:read",
      "quotes:write",
      "assistant:use",
    ],
    tech_office: [
      "overview:view",
      "overview:full",
      "overview:site_metrics",
      "projects:read",
      "projects:write",
      "projects:create",
      "boq:import",
      "financial:read",
      "costing:read",
      "costing:write",
      "ipc:create",
      "change_orders:create",
      "procurement:write",
      "daily_logs:read",
      "daily_logs:approve",
      "daily_logs:submit_unowned",
      "daily_logs:simulate_webhook",
      "inspections:read",
      "inspections:write",
      "inspections:decide",
      "submittals:read",
      "submittals:write",
      "submittals:decide",
      "precon:read",
      "precon:write",
      "delays:read",
      "delays:write",
      "delays:submit_eot",
      "po:read",
      "grn:read",
      "supplier_invoice:read",
      "subcontract:read",
      "subcontract:write",
      "guarantee:read",
      "quotes:read",
      "quotes:write",
      "assistant:use",
    ],
    finance: [
      "overview:view",
      "overview:full",
      "overview:site_metrics",
      "projects:read",
      "financial:read",
      "costing:read",
      "ipc:create",
      "ipc:pay",
      "actual_costs:write",
      "workforce:read",
      "workforce:write",
      "custodies:read",
      "custodies:write",
      "daily_logs:read",
      "inspections:read",
      "delays:read",
      "submittals:read",
      "po:read",
      "grn:read",
      "supplier_invoice:read",
      "supplier_invoice:write",
      "supplier_invoice:pay",
      "subcontract:read",
      "subcontract:finance",
      "subcontractors:manage",
      "subcontractors:ledger",
      "print:purchase_order",
      "print:subcontract_ipc",
      "guarantee:read",
      "guarantee:write",
      "guarantee:company_manage",
      "guarantee:close",
      "quotes:read",
      "assistant:use",
    ],
    procurement: [
      "overview:view",
      "overview:full",
      "overview:site_metrics",
      "projects:read",
      "financial:read",
      "procurement:write",
      "daily_logs:read",
      "inspections:read",
      "delays:read",
      "submittals:read",
      "po:read",
      "po:write",
      "grn:read",
      "grn:write",
      "supplier_invoice:read",
      "supplier_invoice:write",
      "subcontract:read",
      "print:purchase_order",
      "guarantee:read",
      "quotes:read",
    ],
    site_engineer: [
      "overview:view",
      "overview:site_metrics",
      "daily_logs:read",
      "daily_logs:create_own",
      "daily_logs:submit_own",
      "inspections:read",
      "inspections:write",
      "submittals:read",
      "delays:read",
      "delays:write",
      "grn:read",
      "grn:write",
    ],
  };

  for (const role of USER_ROLES) {
    it(`enforces exact permissions for role "${role}"`, () => {
      const allowedSet = new Set(expectedMatrix[role]);
      for (const perm of PERMISSIONS) {
        expect(hasPermission(role, perm)).toBe(allowedSet.has(perm));
      }
    });
  }

  it("never grants financial, project, quote, assistant, approval, or user management permissions to site_engineer", () => {
    const forbiddenForSiteEngineer: Permission[] = [
      "overview:full",
      "projects:read",
      "projects:write",
      "projects:create",
      "boq:import",
      "financial:read",
      "costing:read",
      "costing:write",
      "ipc:create",
      "ipc:approve",
      "ipc:pay",
      "change_orders:create",
      "change_orders:approve",
      "actual_costs:write",
      "procurement:write",
      "daily_logs:approve",
      "daily_logs:submit_unowned",
      "daily_logs:simulate_webhook",
      "quotes:read",
      "quotes:write",
      "assistant:use",
      "users:manage",
    ];

    for (const perm of forbiddenForSiteEngineer) {
      expect(hasPermission("site_engineer", perm)).toBe(false);
    }
  });

  it("enforces all 10 core backend engine permissions across all 6 roles (60 cases)", () => {
    const engineMatrix: Record<
      | "projects:create"
      | "costing:read"
      | "costing:write"
      | "ipc:create"
      | "ipc:approve"
      | "ipc:pay"
      | "change_orders:create"
      | "change_orders:approve"
      | "actual_costs:write"
      | "procurement:write",
      readonly UserRole[]
    > = {
      "projects:create": ["admin", "pm", "tech_office"],
      "costing:read": ["admin", "pm", "tech_office", "finance"],
      "costing:write": ["admin", "pm", "tech_office"],
      "ipc:create": ["admin", "pm", "tech_office", "finance"],
      "ipc:approve": ["admin", "pm"],
      "ipc:pay": ["admin", "finance"],
      "change_orders:create": ["admin", "pm", "tech_office"],
      "change_orders:approve": ["admin", "pm"],
      "actual_costs:write": ["admin", "pm", "finance"],
      "procurement:write": ["admin", "pm", "tech_office", "procurement"],
    };

    for (const [perm, allowedRoles] of Object.entries(engineMatrix) as Array<
      [keyof typeof engineMatrix, readonly UserRole[]]
    >) {
      for (const role of USER_ROLES) {
        expect(hasPermission(role, perm)).toBe(allowedRoles.includes(role));
      }
    }
  });

  it("filters sidebar navigation items per role", () => {
    expect(getPermittedNavItems("admin").map((i) => i.href)).toEqual([
      "/",
      "/projects",
      "/workforce",
      "/custodies",
      "/procurement/purchase-orders",
      "/procurement/grns",
      "/procurement/invoices",
      "/materials",
      "/subcontracts",
      "/subcontractors",
      "/guarantees",
      "/quotes",
      "/daily-logs",
      "/inspections",
      "/submittals",
      "/precon",
      "/delays",
      "/team",
      "/assistant",
      "/users",
    ]);

    expect(getPermittedNavItems("pm").map((i) => i.href)).toEqual([
      "/",
      "/projects",
      "/workforce",
      "/custodies",
      "/procurement/purchase-orders",
      "/procurement/grns",
      "/procurement/invoices",
      "/materials",
      "/subcontracts",
      "/subcontractors",
      "/guarantees",
      "/quotes",
      "/daily-logs",
      "/inspections",
      "/submittals",
      "/precon",
      "/delays",
      "/team",
      "/assistant",
    ]);

    expect(getPermittedNavItems("tech_office").map((i) => i.href)).toEqual([
      "/",
      "/projects",
      "/procurement/purchase-orders",
      "/procurement/grns",
      "/procurement/invoices",
      "/materials",
      "/subcontracts",
      "/guarantees",
      "/quotes",
      "/daily-logs",
      "/inspections",
      "/submittals",
      "/precon",
      "/delays",
      "/team",
      "/assistant",
    ]);

    expect(getPermittedNavItems("finance").map((i) => i.href)).toEqual([
      "/",
      "/projects",
      "/workforce",
      "/custodies",
      "/procurement/purchase-orders",
      "/procurement/grns",
      "/procurement/invoices",
      "/materials",
      "/subcontracts",
      "/subcontractors",
      "/guarantees",
      "/quotes",
      "/daily-logs",
      "/inspections",
      "/submittals",
      "/delays",
      "/team",
      "/assistant",
    ]);

    expect(getPermittedNavItems("procurement").map((i) => i.href)).toEqual([
      "/",
      "/projects",
      "/procurement/purchase-orders",
      "/procurement/grns",
      "/procurement/invoices",
      "/materials",
      "/subcontracts",
      "/guarantees",
      "/quotes",
      "/daily-logs",
      "/inspections",
      "/submittals",
      "/delays",
      "/team",
    ]);

    expect(getPermittedNavItems("site_engineer").map((i) => i.href)).toEqual([
      "/",
      "/procurement/grns",
      "/daily-logs",
      "/inspections",
      "/submittals",
      "/delays",
      "/team",
    ]);
  });

  it("redirects site_engineer to /daily-logs when opening /projects, /quotes, /assistant, or /users, while other roles get 403", () => {
    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "projects:read")
    ).toBe(true);
    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "quotes:read")
    ).toBe(true);
    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "assistant:use")
    ).toBe(true);
    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "users:manage")
    ).toBe(true);

    // Other roles should render Arabic 403 instead of redirecting to /daily-logs
    expect(shouldRedirectSiteEngineerToDailyLogs("pm", "users:manage")).toBe(
      false
    );
    expect(
      shouldRedirectSiteEngineerToDailyLogs("procurement", "assistant:use")
    ).toBe(false);
    expect(
      shouldRedirectSiteEngineerToDailyLogs("procurement", "users:manage")
    ).toBe(false);
  });
});

describe("sanitizeNextPath (?next= open-redirect prevention)", () => {
  it("accepts clean internal relative paths and query strings", () => {
    expect(sanitizeNextPath("/projects")).toBe("/projects");
    expect(sanitizeNextPath("/daily-logs?status=submitted&page=2")).toBe(
      "/daily-logs?status=submitted&page=2"
    );
    expect(
      sanitizeNextPath("/projects/123e4567-e89b-12d3-a456-426614174000")
    ).toBe("/projects/123e4567-e89b-12d3-a456-426614174000");
  });

  it("rejects external origins, protocol-relative URLs, backslashes, and auth route loops", () => {
    expect(sanitizeNextPath("https://evil.com")).toBe("/");
    expect(sanitizeNextPath("http://evil.com/projects")).toBe("/");
    expect(sanitizeNextPath("//evil.com")).toBe("/");
    expect(sanitizeNextPath("///evil.com")).toBe("/");
    expect(sanitizeNextPath("/\\evil.com")).toBe("/");
    expect(sanitizeNextPath("javascript:alert(1)")).toBe("/");
    expect(sanitizeNextPath("/login")).toBe("/");
    expect(sanitizeNextPath("/login?next=/projects")).toBe("/");
    expect(sanitizeNextPath("/auth/signout")).toBe("/");
    expect(sanitizeNextPath("/forgot-password")).toBe("/");
    expect(sanitizeNextPath("")).toBe("/");
    expect(sanitizeNextPath(null)).toBe("/");
    expect(sanitizeNextPath(undefined)).toBe("/");
  });
});

describe("wouldRemoveLastActiveAdmin guard", () => {
  it("blocks demoting or deactivating the last active admin", () => {
    expect(
      wouldRemoveLastActiveAdmin({
        currentRole: "admin",
        currentIsActive: true,
        nextRole: "pm",
        nextIsActive: true,
        activeAdminCount: 1,
      })
    ).toBe(true);

    expect(
      wouldRemoveLastActiveAdmin({
        currentRole: "admin",
        currentIsActive: true,
        nextRole: "admin",
        nextIsActive: false,
        activeAdminCount: 1,
      })
    ).toBe(true);
  });

  it("allows admin role change or deactivation when at least 2 active admins exist", () => {
    expect(
      wouldRemoveLastActiveAdmin({
        currentRole: "admin",
        currentIsActive: true,
        nextRole: "pm",
        nextIsActive: true,
        activeAdminCount: 2,
      })
    ).toBe(false);

    expect(
      wouldRemoveLastActiveAdmin({
        currentRole: "admin",
        currentIsActive: true,
        nextRole: "admin",
        nextIsActive: false,
        activeAdminCount: 2,
      })
    ).toBe(false);
  });

  it("allows modifying non-admins or re-activating an inactive admin", () => {
    expect(
      wouldRemoveLastActiveAdmin({
        currentRole: "pm",
        currentIsActive: true,
        nextRole: "site_engineer",
        nextIsActive: false,
        activeAdminCount: 1,
      })
    ).toBe(false);

    expect(
      wouldRemoveLastActiveAdmin({
        currentRole: "admin",
        currentIsActive: false,
        nextRole: "admin",
        nextIsActive: true,
        activeAdminCount: 1,
      })
    ).toBe(false);
  });
});
