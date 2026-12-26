import { NextRequest, NextResponse } from "next/server";
import { verifyBasicAuthHeader } from "./lib/auth-core";

export function proxy(request: NextRequest) {
  const result = verifyBasicAuthHeader(request.headers.get("authorization"));

  if (result.ok) {
    return NextResponse.next();
  }

  if (result.reason === "missing_config") {
    return new NextResponse(
      "تم تعطيل الوصول: كلمة مرور لوحة التحكم غير مهيأة على الخادم.",
      {
        status: 401,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        },
      }
    );
  }

  return new NextResponse("مطلوب المصادقة للوصول إلى لوحة عمليات كونستراكشن أوربتس.", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Construction Orbits", charset="UTF-8"',
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export const config = {
  matcher: [
    /*
     * Protect every page, Server Action, and API route.
     * Exclude only Next.js static assets and image optimizer internals.
     */
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
