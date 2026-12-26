import "server-only";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { verifyBasicAuthHeader } from "./auth-core";

export function authorizeApiRequest(request: Request): NextResponse | null {
  const result = verifyBasicAuthHeader(request.headers.get("authorization"));
  if (result.ok) {
    return null;
  }

  if (result.reason === "missing_config") {
    return NextResponse.json(
      { error: "تم تعطيل الوصول: كلمة مرور لوحة التحكم غير مهيأة." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    { error: "غير مصرح بالوصول. يرجى تسجيل الدخول." },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": 'Basic realm="Construction Orbits", charset="UTF-8"',
        "Cache-Control": "no-store",
      },
    }
  );
}

export async function verifyServerActionAuth(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  const headerStore = await headers();
  const result = verifyBasicAuthHeader(headerStore.get("authorization"));
  if (result.ok) {
    return { ok: true };
  }

  if (result.reason === "missing_config") {
    return {
      ok: false,
      error: "تم تعطيل الوصول: كلمة مرور لوحة التحكم غير مهيأة.",
    };
  }

  return {
    ok: false,
    error: "غير مصرح بتنفيذ هذا الإجراء.",
  };
}
