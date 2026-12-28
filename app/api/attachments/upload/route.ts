import { NextResponse, type NextRequest } from "next/server";
import {
  ATTACHMENTS_BUCKET,
  MULTIPART_OVERHEAD_BYTES,
  buildAttachmentStoragePath,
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
  type AttachmentEntityType,
} from "@/lib/attachments";
import { AUTH_ERROR_MESSAGES_AR, getCurrentUserProfile } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

const ENTITY_TABLE_MAP: Record<AttachmentEntityType, string> = {
  site_daily_log: "site_daily_logs",
  actual_cost: "actual_costs",
  change_order: "change_orders",
  ipc: "ipc_certificates",
};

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
      "تصنيفا صور قبل وبعد متاحان ليوميات الموقع فقط.",
      400
    );
  }

  // 3) Permission check (early role check; SQL RLS/RPC remains source of truth)
  if (!canRoleUploadEntityAttachments(resolution.profile.role, entityTypeRaw)) {
    return errorJson("FORBIDDEN", AUTH_ERROR_MESSAGES_AR.forbidden, 403);
  }

  // 4) Size validation (reject empty and > ATTACHMENTS_MAX_MB)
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

  // 5) Magic bytes & deep ZIP/OOXML inspection (reject fake ZIPs & macros)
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

  // 7) Resolve entity project_id using caller's session (enforces RLS)
  const supabase = await createSupabaseServerClient();
  const tableName = ENTITY_TABLE_MAP[entityTypeRaw];

  const { data: entityRow, error: entityError } = await supabase
    .from(tableName)
    .select("id, project_id")
    .eq("id", entityIdRaw.trim())
    .maybeSingle();

  if (entityError || !entityRow) {
    return errorJson(
      "ENTITY_NOT_FOUND",
      "السجل المرتبط غير موجود أو ليس لديك صلاحية للوصول إليه.",
      404
    );
  }

  if (typeof entityRow.project_id !== "string" || !isValidUuid(entityRow.project_id)) {
    return errorJson(
      "ENTITY_MISSING_PROJECT",
      "لا يمكن رفع مرفق لسجل غير مرتبط بمشروع.",
      400
    );
  }

  const storagePath = buildAttachmentStoragePath(
    entityRow.project_id,
    entityTypeRaw,
    entityIdRaw.trim(),
    detected.format.ext
  );

  // 8) Upload with user's session (no service_role)
  const { error: uploadError } = await supabase.storage
    .from(ATTACHMENTS_BUCKET)
    .upload(storagePath, buffer, {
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

  // 9) Register attachment via SECURITY DEFINER RPC
  const { data: registered, error: rpcError } = await supabase.rpc(
    "register_attachment",
    {
      p_entity_type: entityTypeRaw,
      p_entity_id: entityIdRaw.trim(),
      p_category: categoryRaw,
      p_storage_path: storagePath,
      p_file_name: displayName,
      p_sha256: sha256,
      p_notes: notes,
      p_project_id: entityRow.project_id,
    }
  );

  if (rpcError || !registered) {
    // 10) Cleanup uploaded object if RPC registration fails
    const { error: removeError } = await supabase.storage
      .from(ATTACHMENTS_BUCKET)
      .remove([storagePath]);

    if (removeError) {
      console.error(
        "[attachments/upload] Failed to clean up unregistered object:",
        storagePath,
        removeError.message
      );
    }

    const code = rpcError?.code === "42501" ? "FORBIDDEN" : "REGISTER_FAILED";
    const status = rpcError?.code === "42501" ? 403 : 400;
    return errorJson(
      code,
      "تعذر تسجيل بيانات المرفق بعد الرفع، وتم إلغاء العملية.",
      status
    );
  }

  return NextResponse.json(
    { ok: true, attachment: registered },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
