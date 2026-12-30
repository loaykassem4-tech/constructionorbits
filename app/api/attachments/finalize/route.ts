import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest, isValidUuid } from "@/lib/attachments";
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
 * Step 3 of Direct-to-Storage 3-Step Upload.
 * Re-locks parent FOR SHARE, verifies object owner + authoritative size & MIME
 * from storage.objects, and transitions the attachment from pending -> ready.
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

  const attachmentId = body.attachment_id;
  if (!isValidUuid(attachmentId)) {
    return errorJson("INVALID_ATTACHMENT_ID", "معرف المرفق غير صالح.", 400);
  }

  const sha256 =
    typeof body.sha256 === "string" && /^[0-9a-f]{64}$/i.test(body.sha256.trim())
      ? body.sha256.trim().toLowerCase()
      : null;

  const supabase = await createSupabaseServerClient();
  const { data: finalized, error: finalizeError } = await supabase.rpc(
    "finalize_attachment",
    {
      p_attachment_id: attachmentId.trim(),
      p_sha256: sha256,
    }
  );

  if (finalizeError || !finalized) {
    const code = finalizeError?.code === "42501" ? "FORBIDDEN" : "FINALIZE_FAILED";
    const status = finalizeError?.code === "42501" ? 403 : 400;
    return errorJson(
      code,
      finalizeError?.message || "تعذر اعتماد المرفق بعد الرفع.",
      status
    );
  }

  return NextResponse.json(
    { ok: true, attachment: finalized },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
