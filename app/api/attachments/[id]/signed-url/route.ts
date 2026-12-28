import { NextResponse, type NextRequest } from "next/server";
import {
  ATTACHMENTS_BUCKET,
  SIGNED_URL_EXPIRES_SECONDS,
  isPreviewableMime,
  isValidUuid,
  sanitizeDisplayFileName,
} from "@/lib/attachments";
import { AUTH_ERROR_MESSAGES_AR, getCurrentUserProfile } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

function notFoundResponse(): NextResponse {
  return NextResponse.json(
    { ok: false, code: "NOT_FOUND", message: "المرفق غير موجود." },
    { status: 404, headers: NO_STORE_HEADERS }
  );
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  // 1) Session check (never uses service_role)
  const resolution = await getCurrentUserProfile();
  if (resolution.status === "unauthenticated") {
    return NextResponse.json(
      {
        ok: false,
        code: "UNAUTHENTICATED",
        message: AUTH_ERROR_MESSAGES_AR.unauthenticated,
      },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }
  if (
    resolution.status === "inactive_profile" ||
    resolution.status === "missing_profile"
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "FORBIDDEN",
        message:
          resolution.status === "inactive_profile"
            ? AUTH_ERROR_MESSAGES_AR.inactive
            : AUTH_ERROR_MESSAGES_AR.missing_profile,
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return notFoundResponse();
  }

  // 2) Read attachment row under user's session (RLS hides deleted / unauthorized rows)
  const supabase = await createSupabaseServerClient();
  const { data: row, error: fetchError } = await supabase
    .from("attachments")
    .select("id, storage_path, file_name, mime_type")
    .eq("id", id.trim())
    .is("deleted_at", null)
    .maybeSingle();

  if (fetchError || !row) {
    // Return uniform 404 to avoid leaking attachment existence
    return notFoundResponse();
  }

  // 3) Generate short-lived Signed URL (60 seconds). Never log the URL.
  const previewable = isPreviewableMime(row.mime_type);
  const safeName = sanitizeDisplayFileName(row.file_name);

  const { data: signed, error: signError } = await supabase.storage
    .from(ATTACHMENTS_BUCKET)
    .createSignedUrl(
      row.storage_path,
      SIGNED_URL_EXPIRES_SECONDS,
      previewable ? undefined : { download: safeName }
    );

  if (signError || !signed?.signedUrl) {
    return notFoundResponse();
  }

  return NextResponse.json(
    {
      ok: true,
      url: signed.signedUrl,
      expiresIn: SIGNED_URL_EXPIRES_SECONDS,
      disposition: previewable ? "inline" : "attachment",
      mimeType: row.mime_type,
      fileName: safeName,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
