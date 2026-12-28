import type { UserRole } from "./permissions";

export const ATTACHMENTS_BUCKET = "coc-attachments";
export const DEFAULT_ATTACHMENTS_MAX_MB = 4;

export const ATTACHMENT_ENTITY_TYPES = [
  "site_daily_log",
  "actual_cost",
  "change_order",
  "ipc",
] as const;

export type AttachmentEntityType = (typeof ATTACHMENT_ENTITY_TYPES)[number];

export const ATTACHMENT_CATEGORIES = [
  "before_photo",
  "after_photo",
  "invoice",
  "approval",
  "general",
] as const;

export type AttachmentCategory = (typeof ATTACHMENT_CATEGORIES)[number];

export const ATTACHMENT_CATEGORY_LABELS_AR: Record<AttachmentCategory, string> = {
  before_photo: "قبل التنفيذ",
  after_photo: "بعد التنفيذ",
  invoice: "فاتورة / مستند صرف",
  approval: "اعتماد / موافقة",
  general: "مستند عام",
};

export const ATTACHMENT_CATEGORY_BADGE_CLASSES: Record<
  AttachmentCategory,
  string
> = {
  before_photo: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200",
  after_photo:
    "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200",
  invoice: "bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200",
  approval: "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200",
  general: "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200",
};

export interface AttachmentRecord {
  id: string;
  project_id: string;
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
}

export function getCategoriesForEntity(
  entityType: AttachmentEntityType
): readonly AttachmentCategory[] {
  if (entityType === "site_daily_log") {
    return ["before_photo", "after_photo", "general"];
  }
  if (entityType === "actual_cost") {
    return ["invoice", "approval", "general"];
  }
  return ["approval", "invoice", "general"];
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
      return role === "admin" || role === "pm" || role === "finance";
    case "ipc":
      return (
        role === "admin" ||
        role === "pm" ||
        role === "tech_office" ||
        role === "finance"
      );
    case "change_order":
      return role === "admin" || role === "pm" || role === "tech_office";
    case "site_daily_log":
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

  if (role === "admin" || role === "pm") {
    return true;
  }

  return (
    uploadedBy === currentUserId &&
    canUpload &&
    entityType !== "actual_cost" &&
    entityStatus === "draft"
  );
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 بايت";
  if (bytes < 1024) return `${bytes} بايت`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} ك.ب`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} م.ب`;
}
