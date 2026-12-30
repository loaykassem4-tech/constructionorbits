import type { UserRole } from "./permissions";

export const ATTACHMENTS_BUCKET = "coc-attachments";
export const DEFAULT_ATTACHMENTS_MAX_MB = 4;
export const LARGE_ATTACHMENTS_MAX_MB = 25;

export const ATTACHMENT_ENTITY_TYPES = [
  "site_daily_log",
  "actual_cost",
  "change_order",
  "ipc",
  "inspection_request",
  "project_delay",
  "purchase_order",
  "grn",
  "supplier_invoice",
  "subcontractor_ipc",
  "subcontract_variation",
  "guarantee_insurance",
  "submittal_revision",
  "precon_study",
] as const;

export type AttachmentEntityType = (typeof ATTACHMENT_ENTITY_TYPES)[number];

export const ATTACHMENT_CATEGORIES = [
  "before_photo",
  "after_photo",
  "site_photo_before",
  "site_photo_after",
  "invoice",
  "delivery_note",
  "measurement_sheet",
  "approval",
  "drawing",
  "signed_consultant_form",
  "financial_claim_doc",
  "general",
  "other",
] as const;

export type AttachmentCategory = (typeof ATTACHMENT_CATEGORIES)[number];

export type AttachmentLockMode = "writable" | "add_only" | "locked";

export const ATTACHMENT_CATEGORY_LABELS_AR: Record<AttachmentCategory, string> = {
  before_photo: "قبل التنفيذ",
  after_photo: "بعد التنفيذ",
  site_photo_before: "صورة موقع (قبل)",
  site_photo_after: "صورة موقع (بعد)",
  invoice: "فاتورة / مستند صرف",
  delivery_note: "إشعار تسليم",
  measurement_sheet: "كشف حصر كميات",
  approval: "اعتماد / موافقة",
  drawing: "مخطط هندسي",
  signed_consultant_form: "نموذج استشاري موقّع",
  financial_claim_doc: "مستند مطالبة مالية (مقيّد)",
  general: "مستند عام",
  other: "أخرى",
};

export const ATTACHMENT_CATEGORY_LABELS_EN: Record<AttachmentCategory, string> = {
  before_photo: "Before Execution",
  after_photo: "After Execution",
  site_photo_before: "Site Photo (Before)",
  site_photo_after: "Site Photo (After)",
  invoice: "Invoice / Payment Doc",
  delivery_note: "Delivery Note",
  measurement_sheet: "Measurement Sheet",
  approval: "Approval",
  drawing: "Drawing",
  signed_consultant_form: "Signed Consultant Form",
  financial_claim_doc: "Financial Claim Doc (Restricted)",
  general: "General Document",
  other: "Other",
};

export const ATTACHMENT_CATEGORY_BADGE_CLASSES: Record<
  AttachmentCategory,
  string
> = {
  before_photo:
    "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
  after_photo:
    "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
  site_photo_before:
    "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
  site_photo_after:
    "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
  invoice:
    "bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30",
  delivery_note:
    "bg-teal-50 text-teal-800 ring-1 ring-inset ring-teal-200 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-400/30",
  measurement_sheet:
    "bg-violet-50 text-violet-800 ring-1 ring-inset ring-violet-200 dark:bg-violet-500/15 dark:text-violet-200 dark:ring-violet-400/30",
  approval:
    "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
  drawing:
    "bg-cyan-50 text-cyan-800 ring-1 ring-inset ring-cyan-200 dark:bg-cyan-500/15 dark:text-cyan-200 dark:ring-cyan-400/30",
  signed_consultant_form:
    "bg-fuchsia-50 text-fuchsia-800 ring-1 ring-inset ring-fuchsia-200 dark:bg-fuchsia-500/15 dark:text-fuchsia-200 dark:ring-fuchsia-400/30",
  financial_claim_doc:
    "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30",
  general:
    "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30",
  other:
    "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30",
};

export interface AttachmentRecord {
  id: string;
  project_id: string | null;
  entity_type: AttachmentEntityType;
  entity_id: string;
  category: AttachmentCategory;
  storage_path: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  sha256: string | null;
  notes: string | null;
  uploaded_by: string;
  created_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
  status?: "pending" | "ready";
  version?: number;
  supersedes_id?: string | null;
  delete_reason?: string | null;
  contains_pricing?: boolean;
}

export function getCategoriesForEntity(
  entityType: AttachmentEntityType,
  role?: UserRole
): readonly AttachmentCategory[] {
  if (entityType === "site_daily_log") {
    return [
      "site_photo_before",
      "site_photo_after",
      "before_photo",
      "after_photo",
      "delivery_note",
      "measurement_sheet",
      "drawing",
      "other",
      "general",
    ];
  }
  if (entityType === "inspection_request") {
    const base: AttachmentCategory[] = [
      "site_photo_before",
      "site_photo_after",
      "drawing",
      "measurement_sheet",
      "delivery_note",
      "general",
      "other",
    ];
    if (role !== "site_engineer") {
      base.unshift("signed_consultant_form");
    }
    return base;
  }
  if (entityType === "project_delay") {
    const base: AttachmentCategory[] = [
      "general",
      "site_photo_before",
      "site_photo_after",
      "approval",
      "drawing",
      "other",
    ];
    if (role && role !== "site_engineer" && role !== "procurement") {
      base.push("financial_claim_doc");
    }
    return base;
  }
  if (entityType === "actual_cost") {
    return ["invoice", "delivery_note", "measurement_sheet", "approval", "other", "general"];
  }
  if (entityType === "change_order") {
    const base: AttachmentCategory[] = [
      "approval",
      "invoice",
      "measurement_sheet",
      "drawing",
      "other",
      "general",
    ];
    if (role && role !== "site_engineer" && role !== "procurement") {
      base.push("financial_claim_doc");
    }
    return base;
  }
  if (entityType === "purchase_order") {
    return ["approval", "general", "drawing", "other"];
  }
  if (entityType === "grn") {
    if (role === "site_engineer") {
      return [
        "delivery_note",
        "general",
        "site_photo_before",
        "site_photo_after",
        "before_photo",
        "after_photo",
      ];
    }
    return [
      "delivery_note",
      "general",
      "site_photo_before",
      "site_photo_after",
      "before_photo",
      "after_photo",
      "approval",
      "other",
    ];
  }
  if (entityType === "supplier_invoice") {
    return ["invoice", "approval", "delivery_note", "general", "other"];
  }
  if (entityType === "subcontractor_ipc") {
    return ["measurement_sheet", "invoice", "approval", "drawing", "general", "other"];
  }
  if (entityType === "subcontract_variation") {
    return ["approval", "measurement_sheet", "drawing", "general", "other"];
  }
  if (entityType === "guarantee_insurance") {
    return ["approval", "general", "invoice", "other"];
  }
  if (entityType === "submittal_revision") {
    const base: AttachmentCategory[] = [
      "drawing",
      "general",
      "approval",
      "measurement_sheet",
      "other",
    ];
    if (role !== "site_engineer") {
      base.unshift("signed_consultant_form");
    }
    return base;
  }
  if (entityType === "precon_study") {
    return ["drawing", "general", "measurement_sheet", "approval", "other"];
  }
  return ["measurement_sheet", "approval", "invoice", "drawing", "other", "general"];
}

export function getAttachmentLockMode(
  entityType: AttachmentEntityType,
  entityStatus: string | null | undefined,
  options?: { commentsClosed?: boolean }
): AttachmentLockMode {
  const status = (entityStatus ?? "").trim().toLowerCase();
  if (!status) {
    return "locked";
  }

  if (entityType === "precon_study") {
    if (status === "intake" || status === "clarification" || status === "estimation") {
      return "writable";
    }
    return "locked";
  }

  if (entityType === "guarantee_insurance") {
    if (status === "active") return "add_only";
    return "locked";
  }

  if (entityType === "actual_cost") {
    if (status === "draft") return "writable";
    if (status === "submitted" || status === "approved") return "add_only";
    return "locked";
  }

  if (entityType === "inspection_request") {
    if (status === "draft") return "writable";
    if (status === "submitted") return "add_only";
    if (status === "approved_with_comments") {
      return options?.commentsClosed ? "locked" : "add_only";
    }
    return "locked";
  }

  if (entityType === "purchase_order") {
    if (status === "draft") return "writable";
    if (status === "pending_approval") return "add_only";
    return "locked";
  }

  if (entityType === "grn") {
    if (status === "draft") return "writable";
    return "locked";
  }

  if (entityType === "project_delay") {
    if (status === "open" || status === "under_review") return "writable";
    if (status === "submitted_eot") return "add_only";
    return "locked";
  }

  if (status === "draft") return "writable";
  if (status === "submitted") return "add_only";
  return "locked";
}

export function isHeicFile(fileName: string, mimeType: string): boolean {
  const mime = mimeType.toLowerCase();
  if (mime === "image/heic" || mime === "image/heif") return true;
  return /\.(heic|heif)$/i.test(fileName);
}

export function isPreviewableMime(mimeType: string): boolean {
  return (
    mimeType === "image/png" ||
    mimeType === "image/jpeg" ||
    mimeType === "image/webp" ||
    mimeType === "application/pdf"
  );
}

export function isImageMime(mimeType: string): boolean {
  return (
    mimeType === "image/png" ||
    mimeType === "image/jpeg" ||
    mimeType === "image/webp"
  );
}

/**
 * Early role check aligned with Phase 1 SQL helpers.
 * SQL RLS & SECURITY DEFINER RPCs remain the single source of truth.
 */
export function canRoleUploadEntityAttachments(
  role: UserRole,
  entityType: AttachmentEntityType
): boolean {
  switch (entityType) {
    case "actual_cost":
      // Phase 7 Locked Decision #1: tech_office may upload supporting docs on actual costs
      return (
        role === "admin" ||
        role === "pm" ||
        role === "tech_office" ||
        role === "finance"
      );
    case "ipc":
      return (
        role === "admin" ||
        role === "pm" ||
        role === "tech_office" ||
        role === "finance"
      );
    case "change_order":
    case "subcontractor_ipc":
    case "subcontract_variation":
    case "submittal_revision":
    case "precon_study":
      return role === "admin" || role === "pm" || role === "tech_office";
    case "guarantee_insurance":
      return role === "admin" || role === "pm" || role === "finance";
    case "purchase_order":
      return role === "admin" || role === "pm" || role === "procurement";
    case "supplier_invoice":
      return (
        role === "admin" ||
        role === "pm" ||
        role === "procurement" ||
        role === "finance"
      );
    case "grn":
      return (
        role === "admin" ||
        role === "pm" ||
        role === "procurement" ||
        role === "site_engineer"
      );
    case "site_daily_log":
    case "inspection_request":
    case "project_delay":
      return (
        role === "admin" ||
        role === "pm" ||
        role === "tech_office" ||
        role === "site_engineer"
      );
  }
}

export function canRoleSoftDeleteAttachment(params: {
  role: UserRole;
  currentUserId: string;
  uploadedBy: string;
  entityType: AttachmentEntityType;
  entityStatus: string | null | undefined;
  canUpload: boolean;
}): boolean {
  const { role, currentUserId, uploadedBy, entityType, entityStatus, canUpload } =
    params;

  // Phase 7: locked and add_only records reject deletes for ALL roles including admin
  if (getAttachmentLockMode(entityType, entityStatus) !== "writable") {
    return false;
  }

  if (role === "admin" || role === "pm") {
    return true;
  }

  return uploadedBy === currentUserId && canUpload;
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 بايت";
  if (bytes < 1024) return `${bytes} بايت`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} ك.ب`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} م.ب`;
}
