import { NextResponse, type NextRequest } from "next/server";
import {
  ATTACHMENTS_BUCKET,
  MULTIPART_OVERHEAD_BYTES,
  canRoleUploadEntityAttachments,
  computeSha256Hex,
  detectAttachmentFormat,
  getAttachmentsMaxBytes,
  getAttachmentsMaxMbLabel,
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
export const maxDuration = 60;

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

function errorJson(code: string, message: string, status: number): NextResponse {
  return NextResponse.json(
    { ok: false, code, message },
    { status, headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: NextRequest) {
  // 1) Session check (never uses service_role)
  const resolution = await getCurrentUserProfile();
  if (resolution.status === "unauthenticated") {
    return errorJson(
      "UNAUTHENTICATED",
      AUTH_ERROR_MESSAGES_AR.unauthenticated,
      401
    );
  }
  if (resolution.status === "inactive_profile") {
    const sb = await createSupabaseServerClient();
    await sb.auth.signOut();
    return errorJson("INACTIVE_PROFILE", AUTH_ERROR_MESSAGES_AR.inactive, 403);
  }
  if (resolution.status === "missing_profile") {
    const sb = await createSupabaseServerClient();
    await sb.auth.signOut();
    return errorJson(
      "MISSING_PROFILE",
      AUTH_ERROR_MESSAGES_AR.missing_profile,
      403
    );
  }

  // 2) Origin CSRF protection
  if (!isSameOriginRequest(request)) {
    return errorJson("INVALID_ORIGIN", "مصدر الطلب غير مسموح به.", 403);
  }

  const maxBytes = getAttachmentsMaxBytes();
  const maxMbLabel = getAttachmentsMaxMbLabel();

  // Pre-check Content-Length before reading body
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (
      Number.isFinite(contentLength) &&
      contentLength > maxBytes + MULTIPART_OVERHEAD_BYTES
    ) {
      return errorJson(
        "FILE_TOO_LARGE",
        `حجم الملف يتجاوز الحد الأقصى المسموح به (${maxMbLabel} ميجابايت).`,
        413
      );
    }
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return errorJson(
      "INVALID_REQUEST",
      "تعذر قراءة بيانات النموذج أو الملف المرفوع.",
      400
    );
  }

  const entityTypeRaw = formData.get("entity_type");
  const entityIdRaw = formData.get("entity_id");
  const categoryRaw = formData.get("category");
  const notesRaw = formData.get("notes");
  const supersedesIdRaw = formData.get("supersedes_id");
  const file = formData.get("file");

  if (!isAttachmentEntityType(entityTypeRaw)) {
    return errorJson("INVALID_ENTITY_TYPE", "نوع الكيان غير صالح.", 400);
  }
  if (!isValidUuid(entityIdRaw)) {
    return errorJson("INVALID_ENTITY_ID", "معرف الكيان غير صالح.", 400);
  }
  if (!isAttachmentCategory(categoryRaw)) {
    return errorJson("INVALID_CATEGORY", "تصنيف المرفق غير صالح.", 400);
  }
  if (!isAllowedCategoryForEntity(entityTypeRaw, categoryRaw)) {
    return errorJson(
      "INVALID_CATEGORY_FOR_ENTITY",
      "تصنيفات صور الموقع متاحة ليوميات الموقع فقط.",
      400
    );
  }

  const supersedesId =
    typeof supersedesIdRaw === "string" && supersedesIdRaw.trim().length > 0
      ? supersedesIdRaw.trim()
      : null;
  if (supersedesId !== null && !isValidUuid(supersedesId)) {
    return errorJson("INVALID_SUPERSEDES_ID", "معرف المرفق السابق غير صالح.", 400);
  }

  // 3) Permission check (early role check; SQL RLS/RPC remains source of truth)
  if (!canRoleUploadEntityAttachments(resolution.profile.role, entityTypeRaw)) {
    return errorJson("FORBIDDEN", AUTH_ERROR_MESSAGES_AR.forbidden, 403);
  }

  // 4) Size validation (reject empty and > 4 MB)
  if (!(file instanceof File)) {
    return errorJson("MISSING_FILE", "يرجى إرفاق ملف صالح للرفع.", 400);
  }
  if (file.size <= 0) {
    return errorJson("EMPTY_FILE", "الملف المرفوع فارغ ولا يحتوي على بيانات.", 400);
  }
  if (file.size > maxBytes) {
    return errorJson(
      "FILE_TOO_LARGE",
      `حجم الملف يتجاوز الحد الأقصى المسموح به (${maxMbLabel} ميجابايت).`,
      413
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.length === 0) {
    return errorJson("EMPTY_FILE", "الملف المرفوع فارغ ولا يحتوي على بيانات.", 400);
  }
  if (buffer.length > maxBytes) {
    return errorJson(
      "FILE_TOO_LARGE",
      `حجم الملف يتجاوز الحد الأقصى المسموح به (${maxMbLabel} ميجابايت).`,
      413
    );
  }

  // 5) Magic bytes & deep ZIP/OOXML inspection (strictly PDF, JPEG, PNG, WebP, XLSX)
  const detected = detectAttachmentFormat(buffer);
  if (!detected.ok) {
    return errorJson(detected.code, detected.message, 400);
  }

  // 6) Server-side SHA-256 & sanitized display name
  const sha256 = computeSha256Hex(buffer);
  const displayName = sanitizeDisplayFileName(file.name);
  const notes =
    typeof notesRaw === "string" && notesRaw.trim().length > 0
      ? notesRaw.trim().slice(0, 1000)
      : null;

  const supabase = await createSupabaseServerClient();
  const trimmedEntityId = entityIdRaw.trim();

  // 7) Step 1: create_attachment_intent (locks parent FOR SHARE, builds path server-side)
  const { data: intentRow, error: intentError } = await supabase.rpc(
    "create_attachment_intent",
    {
      p_entity_type: entityTypeRaw,
      p_entity_id: trimmedEntityId,
      p_category: categoryRaw,
      p_file_name: displayName,
      p_mime_type: detected.format.mimeType,
      p_expected_size_bytes: buffer.length,
      p_supersedes_id: supersedesId,
      p_notes: notes,
      p_sha256: sha256,
    }
  );

  if (intentError || !intentRow) {
    const code = intentError?.code === "42501" ? "FORBIDDEN" : "INTENT_FAILED";
    const status = intentError?.code === "42501" ? 403 : 400;
    return errorJson(
      code,
      intentError?.message || "تعذر إنشاء طلب رفع المرفق أو أن السجل مقفل.",
      status
    );
  }

  const intentRecord = intentRow as { id?: string; storage_path?: string };
  if (
    typeof intentRecord.id !== "string" ||
    typeof intentRecord.storage_path !== "string"
  ) {
    return errorJson("INTENT_FAILED", "استجابة غير مكتملة من خادم المرفقات.", 500);
  }

  // 8) Step 2: Upload bytes with user's JWT (upsert: false; Storage INSERT requires pending intent)
  const { error: uploadError } = await supabase.storage
    .from(ATTACHMENTS_BUCKET)
    .upload(intentRecord.storage_path, buffer, {
      contentType: detected.format.mimeType,
      upsert: false,
    });

  if (uploadError) {
    return errorJson(
      "STORAGE_UPLOAD_FAILED",
      "تعذر رفع الملف إلى مساحة التخزين أو لا تملك صلاحية الرفع لهذا السجل.",
      403
    );
  }

  // 9) Step 3: finalize_attachment (re-locks parent FOR SHARE, reads real size/MIME from storage.objects)
  const { data: finalized, error: finalizeError } = await supabase.rpc(
    "finalize_attachment",
    {
      p_attachment_id: intentRecord.id,
      p_sha256: sha256,
    }
  );

  if (finalizeError || !finalized) {
    const code = finalizeError?.code === "42501" ? "FORBIDDEN" : "FINALIZE_FAILED";
    const status = finalizeError?.code === "42501" ? 403 : 400;
    return errorJson(
      code,
      finalizeError?.message || "تعذر اعتماد المرفق بعد الرفع (ربما تم قفل السجل أثناء الرفع).",
      status
    );
  }

  // 10) Non-blocking duplicate SHA-256 warning across records the caller may read
  let duplicateWarning = false;
  let duplicateCount = 0;
  try {
    const { data: dupRows } = await supabase
      .from("attachments")
      .select("id")
      .eq("sha256", sha256)
      .eq("status", "ready")
      .is("deleted_at", null)
      .neq("entity_id", trimmedEntityId)
      .limit(5);

    if (Array.isArray(dupRows) && dupRows.length > 0) {
      duplicateWarning = true;
      duplicateCount = dupRows.length;
    }
  } catch {
    // Non-blocking warning check
  }

  return NextResponse.json(
    {
      ok: true,
      attachment: finalized,
      duplicateWarning,
      duplicateCount,
    },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
