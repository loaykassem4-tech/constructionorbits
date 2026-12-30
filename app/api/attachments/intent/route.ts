import { NextResponse, type NextRequest } from "next/server";
import {
  ALLOWED_ATTACHMENT_MIMES,
  ATTACHMENTS_BUCKET,
  canRoleUploadEntityAttachments,
  getMaxBytesForEntity,
  isAllowedCategoryForEntity,
  isAttachmentCategory,
  isAttachmentEntityType,
  isSameOriginRequest,
  isValidUuid,
  sanitizeDisplayFileName,
} from "@/lib/attachments";
import { AUTH_ERROR_MESSAGES_AR, getCurrentUserProfile } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

function errorJson(code: string, message: string, status: number): NextResponse {
  return NextResponse.json(
    { ok: false, code, message },
    { status, headers: NO_STORE_HEADERS }
  );
}

/**
 * Step 1 of Direct-to-Storage 3-Step Upload (supports up to 25 MB for
 * submittal_revision drawings without passing binary bytes through Vercel).
 */
export async function POST(request: NextRequest) {
  const resolution = await getCurrentUserProfile();
  if (resolution.status === "unauthenticated") {
    return errorJson("UNAUTHENTICATED", AUTH_ERROR_MESSAGES_AR.unauthenticated, 401);
  }
  if (resolution.status === "inactive_profile") {
    return errorJson("INACTIVE_PROFILE", AUTH_ERROR_MESSAGES_AR.inactive, 403);
  }
  if (resolution.status === "missing_profile") {
    return errorJson("MISSING_PROFILE", AUTH_ERROR_MESSAGES_AR.missing_profile, 403);
  }

  if (!isSameOriginRequest(request)) {
    return errorJson("INVALID_ORIGIN", "مصدر الطلب غير مسموح به.", 403);
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object") {
      return errorJson("INVALID_REQUEST", "صيغة الطلب غير صالحة.", 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return errorJson("INVALID_REQUEST", "تعذر قراءة بيانات الطلب.", 400);
  }

  const entityType = body.entity_type;
  const entityId = body.entity_id;
  const category = body.category;
  const fileNameRaw = typeof body.file_name === "string" ? body.file_name : "";
  const mimeTypeRaw =
    typeof body.mime_type === "string" ? body.mime_type.trim().toLowerCase() : "";
  const expectedSize = Number(body.expected_size_bytes);
  const supersedesId =
    typeof body.supersedes_id === "string" && body.supersedes_id.trim()
      ? body.supersedes_id.trim()
      : null;
  const notes =
    typeof body.notes === "string" && body.notes.trim()
      ? body.notes.trim().slice(0, 1000)
      : null;
  const sha256 =
    typeof body.sha256 === "string" && /^[0-9a-f]{64}$/i.test(body.sha256.trim())
      ? body.sha256.trim().toLowerCase()
      : null;
  const containsPricing = body.contains_pricing === true;

  if (!isAttachmentEntityType(entityType)) {
    return errorJson("INVALID_ENTITY_TYPE", "نوع الكيان غير صالح.", 400);
  }
  if (!isValidUuid(entityId)) {
    return errorJson("INVALID_ENTITY_ID", "معرف الكيان غير صالح.", 400);
  }
  if (!isAttachmentCategory(category)) {
    return errorJson("INVALID_CATEGORY", "تصنيف المرفق غير صالح.", 400);
  }
  if (!isAllowedCategoryForEntity(entityType, category)) {
    return errorJson("INVALID_CATEGORY_FOR_ENTITY", "التصنيف غير متاح لهذا الكيان.", 400);
  }
  if (supersedesId !== null && !isValidUuid(supersedesId)) {
    return errorJson("INVALID_SUPERSEDES_ID", "معرف المرفق السابق غير صالح.", 400);
  }

  if (!canRoleUploadEntityAttachments(resolution.profile.role, entityType)) {
    return errorJson("FORBIDDEN", AUTH_ERROR_MESSAGES_AR.forbidden, 403);
  }

  if (!(ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(mimeTypeRaw)) {
    return errorJson(
      "UNSUPPORTED_FILE_TYPE",
      "صيغة الملف غير مدعومة (PDF, JPEG, PNG, WebP, XLSX فقط).",
      400
    );
  }

  const maxBytes = getMaxBytesForEntity(entityType);
  if (!Number.isFinite(expectedSize) || expectedSize <= 0 || expectedSize > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return errorJson(
      "FILE_TOO_LARGE",
      `حجم الملف يجب أن يكون أكبر من صفر وألا يتجاوز ${maxMb} ميجابايت.`,
      413
    );
  }

  const displayName = sanitizeDisplayFileName(fileNameRaw || "document");
  const supabase = await createSupabaseServerClient();

  const { data: intentRow, error: intentError } = await supabase.rpc(
    "create_attachment_intent",
    {
      p_entity_type: entityType,
      p_entity_id: entityId.trim(),
      p_category: category,
      p_file_name: displayName,
      p_mime_type: mimeTypeRaw,
      p_expected_size_bytes: Math.trunc(expectedSize),
      p_supersedes_id: supersedesId,
      p_notes: notes,
      p_sha256: sha256,
      p_contains_pricing: containsPricing,
    }
  );

  if (intentError || !intentRow) {
    const code = intentError?.code === "42501" ? "FORBIDDEN" : "INTENT_FAILED";
    const status = intentError?.code === "42501" ? 403 : 400;
    return errorJson(
      code,
      intentError?.message || "تعذر إنشاء طلب رفع المرفق.",
      status
    );
  }

  const record = intentRow as { id?: string; storage_path?: string };
  if (typeof record.id !== "string" || typeof record.storage_path !== "string") {
    return errorJson("INTENT_FAILED", "استجابة غير مكتملة من الخادم.", 500);
  }

  return NextResponse.json(
    {
      ok: true,
      attachment_id: record.id,
      storage_path: record.storage_path,
      bucket: ATTACHMENTS_BUCKET,
      max_bytes: maxBytes,
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
