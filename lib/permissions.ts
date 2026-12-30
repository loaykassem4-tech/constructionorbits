/**
 * Single source of truth for Role-Based Access Control (RBAC) across
 * Sidebar navigation, Pages, Server Actions, and API Route Handlers.
 *
 * Deny by default: any role or permission not explicitly granted here is forbidden.
 */

export const USER_ROLES = [
  "admin",
  "pm",
  "tech_office",
  "finance",
  "procurement",
  "site_engineer",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export function isUserRole(value: unknown): value is UserRole {
  return (
    typeof value === "string" &&
    (USER_ROLES as readonly string[]).includes(value)
  );
}

export const ROLE_LABELS_AR: Record<UserRole, string> = {
  admin: "مدير النظام",
  pm: "مدير المشروع",
  tech_office: "المكتب الفني",
  site_engineer: "مهندس الموقع",
  finance: "المالية",
  procurement: "المشتريات",
};

export const ROLE_LABELS_EN: Record<UserRole, string> = {
  admin: "Admin",
  pm: "Project Manager",
  tech_office: "Technical Office",
  site_engineer: "Site Engineer",
  finance: "Finance",
  procurement: "Procurement",
};

export function getRoleLabel(role: UserRole, locale: "ar" | "en" = "ar"): string {
  return locale === "en" ? ROLE_LABELS_EN[role] : ROLE_LABELS_AR[role];
}

export const ROLE_BADGE_CLASSES: Record<UserRole, string> = {
  admin:
    "bg-amber-100 text-amber-950 ring-1 ring-inset ring-accent-gold/60 dark:bg-accent-gold/15 dark:text-amber-200 dark:ring-accent-gold/40",
  pm: "bg-sky-100 text-sky-900 ring-1 ring-inset ring-sky-300 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
  tech_office:
    "bg-indigo-100 text-indigo-900 ring-1 ring-inset ring-indigo-300 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30",
  finance:
    "bg-emerald-100 text-emerald-900 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
  procurement:
    "bg-teal-100 text-teal-900 ring-1 ring-inset ring-teal-300 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-400/30",
  site_engineer:
    "bg-slate-200 text-slate-900 ring-1 ring-inset ring-slate-300 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30",
};

export const PERMISSIONS = [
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
  "daily_logs:create_own",
  "daily_logs:submit_own",
  "daily_logs:submit_unowned",
  "daily_logs:approve",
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
  "precon:read",
  "precon:write",
  "precon:approve",
  "guarantee:read",
  "guarantee:write",
  "guarantee:company_manage",
  "guarantee:close",
  "quotes:read",
  "quotes:write",
  "assistant:use",
  "users:manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export interface RoleMatrixRow {
  overview: "full" | "site_metrics";
  projects: "full" | "read" | "no";
  financialEvm: boolean;
  costing: "write" | "read" | "no";
  ipc: "full" | "approve" | "pay" | "create" | "no";
  changeOrdersCreate: boolean;
  changeOrdersApprove: boolean;
  actualCostsWrite: boolean;
  procurementWrite: boolean;
  workforce: "write" | "read" | "no";
  custodies: "write" | "read" | "no";
  dailyLogs: "view_approve" | "read" | "create_submit_own";
  quotes: "full" | "read" | "no";
  assistant: boolean;
  users: "manage" | "no";
}

/**
 * Exact typed representation of the Section 3 Permission Matrix:
 *
 * Role          | Overview     | Projects | Financial/EVM | Daily Logs               | Quotes | Assistant | Users
 * admin         | full         | full     | yes           | view+approve             | full   | yes       | manage
 * pm            | full         | full     | yes           | view+approve             | full   | yes       | no
 * tech_office   | full         | full     | yes           | view+approve             | full   | yes       | no
 * finance       | full         | read     | yes           | read                     | read   | no        | no
 * procurement   | full         | read     | yes           | read                     | read   | no        | no
 * site_engineer | site metrics | no       | NO            | create/submit own drafts | no     | no        | no
 */
export const PERMISSION_MATRIX: Readonly<Record<UserRole, Readonly<RoleMatrixRow>>> = {
  admin: {
    overview: "full",
    projects: "full",
    financialEvm: true,
    costing: "write",
    ipc: "full",
    changeOrdersCreate: true,
    changeOrdersApprove: true,
    actualCostsWrite: true,
    procurementWrite: true,
    workforce: "write",
    custodies: "write",
    dailyLogs: "view_approve",
    quotes: "full",
    assistant: true,
    users: "manage",
  },
  pm: {
    overview: "full",
    projects: "full",
    financialEvm: true,
    costing: "write",
    ipc: "approve",
    changeOrdersCreate: true,
    changeOrdersApprove: true,
    actualCostsWrite: true,
    procurementWrite: true,
    workforce: "write",
    custodies: "write",
    dailyLogs: "view_approve",
    quotes: "full",
    assistant: true,
    users: "no",
  },
  tech_office: {
    overview: "full",
    projects: "full",
    financialEvm: true,
    costing: "write",
    ipc: "create",
    changeOrdersCreate: true,
    changeOrdersApprove: false,
    actualCostsWrite: false,
    procurementWrite: true,
    workforce: "no",
    custodies: "no",
    dailyLogs: "view_approve",
    quotes: "full",
    assistant: true,
    users: "no",
  },
  finance: {
    overview: "full",
    projects: "read",
    financialEvm: true,
    costing: "read",
    ipc: "pay",
    changeOrdersCreate: false,
    changeOrdersApprove: false,
    actualCostsWrite: true,
    procurementWrite: false,
    workforce: "write",
    custodies: "write",
    dailyLogs: "read",
    quotes: "read",
    assistant: true,
    users: "no",
  },
  procurement: {
    overview: "full",
    projects: "read",
    financialEvm: true,
    costing: "no",
    ipc: "no",
    changeOrdersCreate: false,
    changeOrdersApprove: false,
    actualCostsWrite: false,
    procurementWrite: true,
    workforce: "no",
    custodies: "no",
    dailyLogs: "read",
    quotes: "read",
    assistant: false,
    users: "no",
  },
  site_engineer: {
    overview: "site_metrics",
    projects: "no",
    financialEvm: false,
    costing: "no",
    ipc: "no",
    changeOrdersCreate: false,
    changeOrdersApprove: false,
    actualCostsWrite: false,
    procurementWrite: false,
    workforce: "no",
    custodies: "no",
    dailyLogs: "create_submit_own",
    quotes: "no",
    assistant: false,
    users: "no",
  },
} as const;

function derivePermissionsFromRow(row: RoleMatrixRow): ReadonlySet<Permission> {
  const granted = new Set<Permission>();

  // Overview
  granted.add("overview:view");
  granted.add("overview:site_metrics");
  if (row.overview === "full") {
    granted.add("overview:full");
  }

  // Projects
  if (row.projects === "full" || row.projects === "read") {
    granted.add("projects:read");
  }
  if (row.projects === "full") {
    granted.add("projects:write");
    granted.add("projects:create");
    granted.add("boq:import");
  }

  // Financial / EVM
  if (row.financialEvm) {
    granted.add("financial:read");
  }

  // Costing
  if (row.costing === "read" || row.costing === "write") {
    granted.add("costing:read");
  }
  if (row.costing === "write") {
    granted.add("costing:write");
  }

  // IPCs
  if (row.ipc !== "no") {
    granted.add("ipc:create");
  }
  if (row.ipc === "approve" || row.ipc === "full") {
    granted.add("ipc:approve");
  }
  if (row.ipc === "pay" || row.ipc === "full") {
    granted.add("ipc:pay");
  }

  // Change Orders, Actual Costs & Procurement
  if (row.changeOrdersCreate) {
    granted.add("change_orders:create");
  }
  if (row.changeOrdersApprove) {
    granted.add("change_orders:approve");
  }
  if (row.actualCostsWrite) {
    granted.add("actual_costs:write");
  }
  if (row.procurementWrite) {
    granted.add("procurement:write");
  }

  // Workforce & Payroll (strictly admin, pm, finance)
  if (row.workforce === "read" || row.workforce === "write") {
    granted.add("workforce:read");
  }
  if (row.workforce === "write") {
    granted.add("workforce:write");
  }

  // Custodies & Payment Source (strictly admin, pm, finance)
  if (row.custodies === "read" || row.custodies === "write") {
    granted.add("custodies:read");
  }
  if (row.custodies === "write") {
    granted.add("custodies:write");
  }

  // Daily Logs
  granted.add("daily_logs:read");
  if (row.dailyLogs === "create_submit_own") {
    granted.add("daily_logs:create_own");
    granted.add("daily_logs:submit_own");
  }
  if (row.dailyLogs === "view_approve") {
    granted.add("daily_logs:approve");
    granted.add("daily_logs:submit_unowned");
    granted.add("daily_logs:simulate_webhook");
  }

  // Phase 8: WIR/MIR Inspections & Site Delays / EOT
  granted.add("inspections:read");
  granted.add("delays:read");
  // Phase 11B: Drawings & Material Submittals (site_engineer read-only current approved)
  granted.add("submittals:read");
  if (row.dailyLogs === "create_submit_own") {
    granted.add("inspections:write");
    granted.add("delays:write");
  }
  if (row.dailyLogs === "view_approve") {
    granted.add("inspections:write");
    granted.add("inspections:decide");
    granted.add("submittals:write");
    granted.add("submittals:decide");
    granted.add("precon:read");
    granted.add("precon:write");
    granted.add("delays:write");
    granted.add("delays:submit_eot");
  }
  if (row.users === "manage" || row.changeOrdersApprove) {
    // admin, pm
    granted.add("precon:approve");
  }

  // Phase 9A: 3-Way Matching (PO -> GRN -> Supplier Invoice)
  // GRN read is available to all 6 roles (site_engineer scoped to assigned projects, zero SAR)
  granted.add("grn:read");
  if (row.dailyLogs === "create_submit_own") {
    granted.add("grn:write");
  }
  if (row.projects !== "no") {
    // admin, pm, tech_office, finance, procurement (NEVER site_engineer)
    granted.add("po:read");
    granted.add("supplier_invoice:read");
  }
  if (row.users === "manage") {
    // admin
    granted.add("po:write");
    granted.add("po:approve");
    granted.add("grn:write");
    granted.add("supplier_invoice:write");
    granted.add("supplier_invoice:approve");
    granted.add("supplier_invoice:pay");
    granted.add("supplier_invoice:void");
  } else if (row.changeOrdersApprove) {
    // pm
    granted.add("po:write");
    granted.add("po:approve");
    granted.add("grn:write");
    granted.add("supplier_invoice:approve");
  } else if (row.procurementWrite && !row.changeOrdersCreate) {
    // procurement
    granted.add("po:write");
    granted.add("grn:write");
    granted.add("supplier_invoice:write");
  } else if (row.ipc === "pay") {
    // finance
    granted.add("supplier_invoice:write");
    granted.add("supplier_invoice:pay");
  }

  // Phase 9B: Subcontractor Contracts, Variations, Opening Balances & IPCs (ZERO site_engineer access)
  if (row.projects !== "no") {
    // admin, pm, tech_office, finance, procurement
    granted.add("subcontract:read");
  }
  if (row.users === "manage") {
    // admin
    granted.add("subcontract:write");
    granted.add("subcontract:approve");
    granted.add("subcontract:finance");
    granted.add("subcontract:opening_approve");
    granted.add("subcontractors:manage");
    granted.add("subcontractors:ledger");
    granted.add("print:purchase_order");
    granted.add("print:subcontract_ipc");
  } else if (row.changeOrdersApprove) {
    // pm
    granted.add("subcontract:write");
    granted.add("subcontract:approve");
    granted.add("subcontractors:manage");
    granted.add("subcontractors:ledger");
    granted.add("print:purchase_order");
    granted.add("print:subcontract_ipc");
  } else if (row.changeOrdersCreate) {
    // tech_office
    granted.add("subcontract:write");
  } else if (row.ipc === "pay") {
    // finance
    granted.add("subcontract:finance");
    granted.add("subcontractors:manage");
    granted.add("subcontractors:ledger");
    granted.add("print:purchase_order");
    granted.add("print:subcontract_ipc");
  } else if (row.procurementWrite && !row.changeOrdersCreate) {
    // procurement
    granted.add("print:purchase_order");
  }

  // Phase 9C: Bank Guarantees & Insurance (ZERO site_engineer access)
  if (row.projects !== "no") {
    // admin, pm, tech_office, finance, procurement
    granted.add("guarantee:read");
  }
  if (row.users === "manage" || row.ipc === "pay") {
    // admin, finance: full project & company manage + release/claim/cancel
    granted.add("guarantee:write");
    granted.add("guarantee:company_manage");
    granted.add("guarantee:close");
  } else if (row.changeOrdersApprove) {
    // pm: project-level create/edit/extend/adjust only (NO company manage, NO release/claim/cancel)
    granted.add("guarantee:write");
  }

  // Quotes
  if (row.quotes === "full" || row.quotes === "read") {
    granted.add("quotes:read");
  }
  if (row.quotes === "full") {
    granted.add("quotes:write");
  }

  // Assistant
  if (row.assistant) {
    granted.add("assistant:use");
  }

  // Users
  if (row.users === "manage") {
    granted.add("users:manage");
  }

  return granted;
}

const DERIVED_ROLE_PERMISSIONS: Readonly<
  Record<UserRole, ReadonlySet<Permission>>
> = {
  admin: derivePermissionsFromRow(PERMISSION_MATRIX.admin),
  pm: derivePermissionsFromRow(PERMISSION_MATRIX.pm),
  tech_office: derivePermissionsFromRow(PERMISSION_MATRIX.tech_office),
  finance: derivePermissionsFromRow(PERMISSION_MATRIX.finance),
  procurement: derivePermissionsFromRow(PERMISSION_MATRIX.procurement),
  site_engineer: derivePermissionsFromRow(PERMISSION_MATRIX.site_engineer),
};

/**
 * Deny-by-default permission check.
 * Unknown/null/invalid roles or unknown permissions always return false.
 */
export function hasPermission(
  role: UserRole | string | null | undefined,
  permission: Permission
): boolean {
  if (!isUserRole(role)) {
    return false;
  }
  if (!(PERMISSIONS as readonly string[]).includes(permission)) {
    return false;
  }
  return DERIVED_ROLE_PERMISSIONS[role].has(permission);
}

/**
 * Permissions corresponding to /projects, /quotes, /assistant, and /users.
 * When a site_engineer opens any of these pages, Section 3 requires redirecting to /daily-logs.
 */
const SITE_ENGINEER_REDIRECT_PERMISSIONS: ReadonlySet<Permission> = new Set([
  "projects:read",
  "projects:write",
  "boq:import",
  "financial:read",
  "workforce:read",
  "workforce:write",
  "custodies:read",
  "custodies:write",
  "po:read",
  "po:write",
  "po:approve",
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
  "precon:read",
  "precon:write",
  "precon:approve",
  "guarantee:read",
  "guarantee:write",
  "guarantee:company_manage",
  "guarantee:close",
  "quotes:read",
  "quotes:write",
  "assistant:use",
  "users:manage",
]);

export function shouldRedirectSiteEngineerToDailyLogs(
  role: UserRole,
  missingPermission: Permission
): boolean {
  return (
    role === "site_engineer" &&
    SITE_ENGINEER_REDIRECT_PERMISSIONS.has(missingPermission)
  );
}

export type NavGroupKey = "procurement" | "contracts_guarantees";

export interface NavItemDefinition {
  href:
    | "/"
    | "/projects"
    | "/workforce"
    | "/custodies"
    | "/materials"
    | "/procurement/purchase-orders"
    | "/procurement/grns"
    | "/procurement/invoices"
    | "/subcontracts"
    | "/subcontractors"
    | "/guarantees"
    | "/quotes"
    | "/daily-logs"
    | "/inspections"
    | "/submittals"
    | "/precon"
    | "/delays"
    | "/team"
    | "/assistant"
    | "/users";
  label: string;
  requiredPermission: Permission;
  group?: NavGroupKey;
}

export const SIDEBAR_NAV_ITEMS: readonly NavItemDefinition[] = [
  {
    href: "/",
    label: "نظرة عامة",
    requiredPermission: "overview:view",
  },
  {
    href: "/projects",
    label: "المشاريع والرقابة",
    requiredPermission: "projects:read",
  },
  {
    href: "/workforce",
    label: "العمالة والرواتب",
    requiredPermission: "workforce:read",
  },
  {
    href: "/custodies",
    label: "العُهَد ومصدر الدفع",
    requiredPermission: "custodies:read",
  },
  {
    href: "/procurement/purchase-orders",
    label: "أوامر الشراء",
    requiredPermission: "po:read",
    group: "procurement",
  },
  {
    href: "/procurement/grns",
    label: "استلام المواد (GRN)",
    requiredPermission: "grn:read",
    group: "procurement",
  },
  {
    href: "/procurement/invoices",
    label: "فواتير الموردين",
    requiredPermission: "supplier_invoice:read",
    group: "procurement",
  },
  {
    href: "/materials",
    label: "كتالوج أسعار المواد",
    requiredPermission: "projects:read",
    group: "procurement",
  },
  {
    href: "/subcontracts",
    label: "عقود ومستخلصات المقاولين",
    requiredPermission: "subcontract:read",
    group: "contracts_guarantees",
  },
  {
    href: "/subcontractors",
    label: "دليل وكشف حساب المقاولين",
    requiredPermission: "subcontractors:ledger",
    group: "contracts_guarantees",
  },
  {
    href: "/guarantees",
    label: "الضمانات والتأمين",
    requiredPermission: "guarantee:read",
    group: "contracts_guarantees",
  },
  {
    href: "/quotes",
    label: "مراجعة عروض الأسعار",
    requiredPermission: "quotes:read",
  },
  {
    href: "/daily-logs",
    label: "يوميات الموقع",
    requiredPermission: "daily_logs:read",
  },
  {
    href: "/inspections",
    label: "طلبات الفحص (WIR/MIR)",
    requiredPermission: "inspections:read",
  },
  {
    href: "/submittals",
    label: "المخططات واعتماد المواد (SD/MS)",
    requiredPermission: "submittals:read",
  },
  {
    href: "/precon",
    label: "استوديو ما قبل التنفيذ",
    requiredPermission: "precon:read",
  },
  {
    href: "/delays",
    label: "التأخيرات والتمديد (EOT)",
    requiredPermission: "delays:read",
  },
  {
    href: "/team",
    label: "الفريق والمهام",
    requiredPermission: "overview:view",
  },
  {
    href: "/assistant",
    label: "المساعد الذكي",
    requiredPermission: "assistant:use",
  },
  {
    href: "/users",
    label: "إدارة المستخدمين",
    requiredPermission: "users:manage",
  },
] as const;

export const SIDEBAR_NAV_LABELS_EN: Record<NavItemDefinition["href"], string> = {
  "/": "Overview",
  "/projects": "Projects & Controls",
  "/workforce": "Workforce & Payroll",
  "/custodies": "Custodies & Cash",
  "/procurement/purchase-orders": "Purchase Orders",
  "/procurement/grns": "Goods Receipts (GRN)",
  "/procurement/invoices": "Supplier Invoices",
  "/materials": "Material Price Catalog",
  "/subcontracts": "Subcontracts & IPCs",
  "/subcontractors": "Subcontractors & Ledger",
  "/guarantees": "Guarantees & Insurance",
  "/quotes": "Quote Reviews",
  "/daily-logs": "Daily Site Logs",
  "/inspections": "Inspections (WIR/MIR)",
  "/submittals": "Drawings & Submittals (SD/MS)",
  "/precon": "Pre-Construction Studio",
  "/delays": "Delays & EOT",
  "/team": "Team & Tasks",
  "/assistant": "AI Assistant",
  "/users": "Users & Access",
};

export function getNavItemLabel(
  item: Pick<NavItemDefinition, "href" | "label">,
  locale: "ar" | "en" = "ar"
): string {
  return locale === "en" ? SIDEBAR_NAV_LABELS_EN[item.href] : item.label;
}

export function getPermittedNavItems(
  role: UserRole
): readonly NavItemDefinition[] {
  return SIDEBAR_NAV_ITEMS.filter((item) =>
    hasPermission(role, item.requiredPermission)
  );
}

const DISALLOWED_NEXT_PREFIXES = [
  "/login",
  "/forgot-password",
  "/reset-password",
  "/auth/",
] as const;

/**
 * Validates and sanitizes ?next= redirect targets so ONLY internal relative paths are accepted.
 * Rejects external URLs, protocol-relative URLs (//evil.com), backslashes (/\evil.com),
 * control characters, and auth route loops.
 */
export function sanitizeNextPath(
  raw: string | null | undefined,
  fallback = "/"
): string {
  if (!raw || typeof raw !== "string") {
    return fallback;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 1024) {
    return fallback;
  }

  // Must begin with a single "/" and never "//" or "/\" or contain ASCII control chars / backslashes
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return fallback;
  }

  try {
    const base = "http://internal.local";
    const parsed = new URL(trimmed, base);
    if (parsed.origin !== base) {
      return fallback;
    }
    if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) {
      return fallback;
    }

    for (const prefix of DISALLOWED_NEXT_PREFIXES) {
      if (
        parsed.pathname === prefix ||
        parsed.pathname.startsWith(
          prefix.endsWith("/") ? prefix : `${prefix}/`
        )
      ) {
        return fallback;
      }
    }

    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return fallback;
  }
}
