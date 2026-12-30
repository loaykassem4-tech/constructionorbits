import { createHash, randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import type { UserRole } from "./permissions";

export const ATTACHMENTS_BUCKET = "coc-attachments";
export const DEFAULT_ATTACHMENTS_MAX_MB = 4;
export const LARGE_ATTACHMENTS_MAX_MB = 25;
export const SIGNED_URL_EXPIRES_SECONDS = 60;
export const MULTIPART_OVERHEAD_BYTES = 256 * 1024;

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

export const ALLOWED_ATTACHMENT_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;

export type AllowedAttachmentMime = (typeof ALLOWED_ATTACHMENT_MIMES)[number];

export type DetectedAttachmentFormat =
  | { kind: "png"; ext: "png"; mimeType: "image/png"; previewable: true }
  | { kind: "jpeg"; ext: "jpg"; mimeType: "image/jpeg"; previewable: true }
  | { kind: "webp"; ext: "webp"; mimeType: "image/webp"; previewable: true }
  | { kind: "pdf"; ext: "pdf"; mimeType: "application/pdf"; previewable: true }
  | {
      kind: "xlsx";
      ext: "xlsx";
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      previewable: false;
    };

export type FormatDetectionResult =
  | { ok: true; format: DetectedAttachmentFormat }
  | { ok: false; code: "UNSUPPORTED_FILE_TYPE" | "MACROS_NOT_ALLOWED" | "CORRUPT_ARCHIVE"; message: string };

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

export function isAttachmentEntityType(
  value: unknown
): value is AttachmentEntityType {
  return (
    typeof value === "string" &&
    (ATTACHMENT_ENTITY_TYPES as readonly string[]).includes(value)
  );
}

export function isAttachmentCategory(
  value: unknown
): value is AttachmentCategory {
  return (
    typeof value === "string" &&
    (ATTACHMENT_CATEGORIES as readonly string[]).includes(value)
  );
}

export function isAllowedCategoryForEntity(
  entityType: AttachmentEntityType,
  category: AttachmentCategory
): boolean {
  if (
    category === "before_photo" ||
    category === "after_photo" ||
    category === "site_photo_before" ||
    category === "site_photo_after"
  ) {
    return (
      entityType === "site_daily_log" ||
      entityType === "inspection_request" ||
      entityType === "project_delay" ||
      entityType === "grn"
    );
  }
  if (entityType === "grn" && category === "invoice") {
    return false;
  }
  if (category === "signed_consultant_form") {
    return (
      entityType === "inspection_request" || entityType === "submittal_revision"
    );
  }
  if (category === "financial_claim_doc") {
    return entityType === "project_delay" || entityType === "change_order";
  }
  return true;
}

export function getCategoriesForEntity(
  entityType: AttachmentEntityType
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
  if (entityType === "actual_cost") {
    return ["invoice", "delivery_note", "measurement_sheet", "approval", "other", "general"];
  }
  return ["approval", "invoice", "measurement_sheet", "drawing", "other", "general"];
}

export function isPreviewableMime(mimeType: string): boolean {
  return (
    mimeType === "image/png" ||
    mimeType === "image/jpeg" ||
    mimeType === "image/webp" ||
    mimeType === "application/pdf"
  );
}

export function getAttachmentsMaxMb(): number {
  const raw = process.env.ATTACHMENTS_MAX_MB;
  const parsed = raw ? Number(raw) : DEFAULT_ATTACHMENTS_MAX_MB;
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_ATTACHMENTS_MAX_MB;
}

export function getAttachmentsMaxBytes(): number {
  return Math.floor(getAttachmentsMaxMb() * 1024 * 1024);
}

export function getMaxBytesForEntity(entityType: AttachmentEntityType): number {
  if (entityType === "submittal_revision" || entityType === "precon_study") {
    return LARGE_ATTACHMENTS_MAX_MB * 1024 * 1024;
  }
  return getAttachmentsMaxBytes();
}

export function getAttachmentsMaxMbLabel(): string {
  const mb = getAttachmentsMaxMb();
  return Number.isInteger(mb) ? String(mb) : mb.toFixed(1);
}

/**
 * Early role check aligned with Phase 1 SQL helpers.
 * SQL RLS & SECURITY DEFINER RPCs remain the single source of truth.
 */
export function canRoleViewEntityAttachments(
  role: UserRole,
  entityType: AttachmentEntityType
): boolean {
  switch (entityType) {
    case "precon_study":
      return role === "admin" || role === "pm" || role === "tech_office";
    case "actual_cost":
    case "ipc":
      return (
        role === "admin" ||
        role === "pm" ||
        role === "tech_office" ||
        role === "finance"
      );
    case "change_order":
    case "purchase_order":
    case "supplier_invoice":
    case "subcontractor_ipc":
    case "subcontract_variation":
    case "guarantee_insurance":
      return (
        role === "admin" ||
        role === "pm" ||
        role === "tech_office" ||
        role === "finance" ||
        role === "procurement"
      );
    case "site_daily_log":
    case "inspection_request":
    case "project_delay":
    case "grn":
    case "submittal_revision":
      return true;
  }
}

export function canRoleUploadEntityAttachments(
  role: UserRole,
  entityType: AttachmentEntityType
): boolean {
  switch (entityType) {
    case "precon_study":
      return role === "admin" || role === "pm" || role === "tech_office";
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

/**
 * Strict same-origin CSRF guard for state-changing requests.
 */
export function isSameOriginRequest(request: Request): boolean {
  const originHeader = request.headers.get("origin");
  if (!originHeader) {
    return false;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }

  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const hostHeader = (forwardedHost || request.headers.get("host") || "").trim();
  if (!hostHeader) {
    return false;
  }

  return parsedOrigin.host.toLowerCase() === hostHeader.toLowerCase();
}

/**
 * Cleans user-supplied file name for display/download metadata only.
 * Never used inside the storage path.
 */
export function sanitizeDisplayFileName(raw: string | null | undefined): string {
  const fallback = "attachment";
  if (!raw || typeof raw !== "string") {
    return fallback;
  }

  // Strip directory components if any browser sent a full path
  const baseName = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = baseName
    // Remove ASCII control chars & bidi override characters
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, "")
    // Replace remaining unsafe filename characters
    .replace(/[<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return fallback;
  }

  if (cleaned.length <= 255) {
    return cleaned;
  }

  const dotIdx = cleaned.lastIndexOf(".");
  if (dotIdx > 0 && cleaned.length - dotIdx <= 12) {
    const ext = cleaned.slice(dotIdx);
    return `${cleaned.slice(0, 255 - ext.length)}${ext}`;
  }
  return cleaned.slice(0, 255);
}

export function buildAttachmentStoragePath(
  projectId: string | null,
  entityType: AttachmentEntityType,
  entityId: string,
  ext: DetectedAttachmentFormat["ext"]
): string {
  const prefix = projectId === null ? "company" : projectId.toLowerCase();
  return `${prefix}/${entityType}/${entityId.toLowerCase()}/${randomUUID().toLowerCase()}.${ext}`;
}

export function computeSha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

// ----------------------------------------------------------------------------
// ZIP Central Directory Inspection for OOXML (DOCX / XLSX) & Macro Blocking
// ----------------------------------------------------------------------------

const ZIP_MAX_ENTRIES = 2000;
const ZIP_MAX_SINGLE_XML_BYTES = 2 * 1024 * 1024;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CDH_SIG = 0x02014b50;
const ZIP_LFH_SIG = 0x04034b50;

interface ZipEntryMeta {
  name: string;
  flags: number;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const MACRO_PATH_PATTERNS: readonly RegExp[] = [
  /vbaproject\.bin$/i,
  /vbadata\.xml$/i,
  /vbasignature\.bin$/i,
  /(?:^|\/)xl\/macrosheets\//i,
  /(?:^|\/)xl\/vba/i,
  /(?:^|\/)word\/vba/i,
  /(?:^|\/)xl\/dialogsheets\//i,
  /(?:^|\/)macros\//i,
  /\.xlsm$/i,
  /\.docm$/i,
  /\.dotm$/i,
  /\.xltm$/i,
];

function findZipEndOfCentralDirectory(buffer: Buffer): number {
  const minEocdSize = 22;
  if (buffer.length < minEocdSize) {
    return -1;
  }
  const maxCommentLen = 0xffff;
  const searchStart = Math.max(0, buffer.length - minEocdSize - maxCommentLen);
  for (let i = buffer.length - minEocdSize; i >= searchStart; i--) {
    if (buffer.readUInt32LE(i) === ZIP_EOCD_SIG) {
      return i;
    }
  }
  return -1;
}

function parseZipEntries(buffer: Buffer): ZipEntryMeta[] | null {
  const eocdOffset = findZipEndOfCentralDirectory(buffer);
  if (eocdOffset === -1) {
    return null;
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (
    totalEntries === 0 ||
    totalEntries > ZIP_MAX_ENTRIES ||
    cdOffset + cdSize > buffer.length ||
    cdOffset + cdSize > eocdOffset
  ) {
    return null;
  }

  const entries: ZipEntryMeta[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buffer.length) {
      return null;
    }
    if (buffer.readUInt32LE(cursor) !== ZIP_CDH_SIG) {
      return null;
    }

    const flags = buffer.readUInt16LE(cursor + 8);
    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buffer.length) {
      return null;
    }

    const name = buffer.subarray(nameStart, nameEnd).toString("utf8");
    entries.push({
      name,
      flags,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor = nameEnd + extraLen + commentLen;
  }

  return entries;
}

function readZipEntryText(buffer: Buffer, entry: ZipEntryMeta): string | null {
  if (entry.uncompressedSize > ZIP_MAX_SINGLE_XML_BYTES) {
    return null;
  }
  const lfh = entry.localHeaderOffset;
  if (lfh + 30 > buffer.length || buffer.readUInt32LE(lfh) !== ZIP_LFH_SIG) {
    return null;
  }

  const localNameLen = buffer.readUInt16LE(lfh + 26);
  const localExtraLen = buffer.readUInt16LE(lfh + 28);
  const dataStart = lfh + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;

  if (dataEnd > buffer.length) {
    return null;
  }

  const rawData = buffer.subarray(dataStart, dataEnd);

  if (entry.compressionMethod === 0) {
    return rawData.toString("utf8");
  }
  if (entry.compressionMethod === 8) {
    try {
      const inflated = inflateRawSync(rawData, {
        maxOutputLength: ZIP_MAX_SINGLE_XML_BYTES,
      });
      return inflated.toString("utf8");
    } catch {
      return null;
    }
  }
  return null;
}

function inspectOoxmlZip(buffer: Buffer): FormatDetectionResult {
  const entries = parseZipEntries(buffer);
  if (!entries) {
    return {
      ok: false,
      code: "CORRUPT_ARCHIVE",
      message: "تعذر قراءة بنية ملف Office المضغوط أو أن الملف تالف.",
    };
  }

  const normalizedNames = new Set<string>();

  for (const entry of entries) {
    // Reject encrypted ZIP entries
    if ((entry.flags & 0x1) !== 0) {
      return {
        ok: false,
        code: "UNSUPPORTED_FILE_TYPE",
        message: "الملفات المشفرة أو المحمية بكلمة مرور غير مدعومة.",
      };
    }

    const norm = entry.name.replace(/\\/g, "/").replace(/^\/+/, "");
    normalizedNames.add(norm.toLowerCase());

    if (MACRO_PATH_PATTERNS.some((re) => re.test(norm))) {
      return {
        ok: false,
        code: "MACROS_NOT_ALLOWED",
        message: "مرفوض أمنياً: يحتوي الملف على وحدات ماكرو (Macros) غير مسموح بها.",
      };
    }
  }

  const contentTypesEntry = entries.find(
    (e) =>
      e.name.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase() ===
      "[content_types].xml"
  );
  const hasRels = normalizedNames.has("_rels/.rels");
  const hasWordDoc = normalizedNames.has("word/document.xml");
  const hasExcelWorkbook = normalizedNames.has("xl/workbook.xml");

  if (!contentTypesEntry || !hasRels || !hasExcelWorkbook) {
    return {
      ok: false,
      code: "UNSUPPORTED_FILE_TYPE",
      message:
        "المحتوى الداخلي للملف لا يطابق جدول XLSX صالحاً (تم رفض الأرشيف أو ملف DOCX غير المدعوم).",
    };
  }

  if (hasWordDoc) {
    return {
      ok: false,
      code: "UNSUPPORTED_FILE_TYPE",
      message: "بنية الملف غير واضحة ولا تطابق جدول XLSX صالحاً.",
    };
  }

  const contentTypesXml = readZipEntryText(buffer, contentTypesEntry);
  if (!contentTypesXml) {
    return {
      ok: false,
      code: "CORRUPT_ARCHIVE",
      message: "تعذر التحقق من بيانات نوع المحتوى داخل ملف Office.",
    };
  }

  if (/macroenabled/i.test(contentTypesXml) || /vbaProject/i.test(contentTypesXml)) {
    return {
      ok: false,
      code: "MACROS_NOT_ALLOWED",
      message: "مرفوض أمنياً: الملف يدعم أو يحتوي وحدات ماكرو (Macros).",
    };
  }

  if (!contentTypesXml.includes("spreadsheetml.sheet")) {
    return {
      ok: false,
      code: "UNSUPPORTED_FILE_TYPE",
      message: "نوع المحتوى الداخلي للملف لا يطابق جدول Excel (.xlsx).",
    };
  }

  return {
    ok: true,
    format: {
      kind: "xlsx",
      ext: "xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      previewable: false,
    },
  };
}

/**
 * Detects file format strictly from magic bytes (and internal ZIP structure for DOCX/XLSX).
 * Never trusts client-provided MIME type or file extension.
 */
export function detectAttachmentFormat(buffer: Buffer): FormatDetectionResult {
  if (buffer.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return {
        ok: true,
        format: { kind: "png", ext: "png", mimeType: "image/png", previewable: true },
      };
    }
  }

  if (buffer.length >= 3) {
    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return {
        ok: true,
        format: { kind: "jpeg", ext: "jpg", mimeType: "image/jpeg", previewable: true },
      };
    }
  }

  if (buffer.length >= 12) {
    // WebP: RIFF....WEBP
    if (
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46 &&
      buffer[8] === 0x57 &&
      buffer[9] === 0x45 &&
      buffer[10] === 0x42 &&
      buffer[11] === 0x50
    ) {
      return {
        ok: true,
        format: { kind: "webp", ext: "webp", mimeType: "image/webp", previewable: true },
      };
    }
  }

  if (buffer.length >= 5) {
    // PDF: %PDF-
    if (
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46 &&
      buffer[4] === 0x2d
    ) {
      return {
        ok: true,
        format: { kind: "pdf", ext: "pdf", mimeType: "application/pdf", previewable: true },
      };
    }
  }

  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    ((buffer[2] === 0x03 && buffer[3] === 0x04) ||
      (buffer[2] === 0x05 && buffer[3] === 0x06) ||
      (buffer[2] === 0x07 && buffer[3] === 0x08))
  ) {
    return inspectOoxmlZip(buffer);
  }

  return {
    ok: false,
    code: "UNSUPPORTED_FILE_TYPE",
    message:
      "نوع الملف غير مدعوم. الصيغ المسموحة فقط: PDF, JPEG, PNG, WebP, XLSX.",
  };
}
