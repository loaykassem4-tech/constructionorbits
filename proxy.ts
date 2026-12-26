import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { sanitizeNextPath } from "./lib/permissions";
import { getSupabasePublicEnv } from "./lib/supabase/public-env";

const PUBLIC_PAGE_PATHS = new Set([
  "/login",
  "/forgot-password",
  "/reset-password",
]);

const PUBLIC_AUTH_PREFIXES = ["/auth/confirm", "/auth/signout"] as const;

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_PAGE_PATHS.has(pathname)) {
    return true;
  }
  return PUBLIC_AUTH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

/**
 * Copies any refreshed or cleared Set-Cookie headers produced by @supabase/ssr
 * onto a custom redirect or JSON response so tokens are never lost across redirects.
 */
function withRefreshedCookies(
  sourceResponse: NextResponse,
  targetResponse: NextResponse
): NextResponse {
  for (const cookie of sourceResponse.cookies.getAll()) {
    targetResponse.cookies.set(cookie);
  }
  targetResponse.headers.set(
    "Cache-Control",
    "private, no-store, max-age=0"
  );
  return targetResponse;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  let supabaseResponse = NextResponse.next({
    request,
  });

  let url: string;
  let publishableKey: string;
  try {
    const env = getSupabasePublicEnv();
    url = env.url;
    publishableKey = env.publishableKey;
  } catch {
    if (isApiPath(pathname)) {
      return NextResponse.json(
        { error: "إعدادات المصادقة على الخادم غير مكتملة." },
        {
          status: 503,
          headers: { "Cache-Control": "private, no-store, max-age=0" },
        }
      );
    }
    if (isPublicPath(pathname)) {
      return supabaseResponse;
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "?error=config";
    return NextResponse.redirect(loginUrl);
  }

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        supabaseResponse = NextResponse.next({
          request,
        });
        for (const { name, value, options } of cookiesToSet) {
          supabaseResponse.cookies.set(name, value, options);
        }
      },
    },
  });

  // Always verify session on the server with getUser() (never getSession()).
  // Calling getUser() here also triggers token refresh via cookies.setAll above.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (isPublicPath(pathname)) {
    supabaseResponse.headers.set(
      "Cache-Control",
      "private, no-store, max-age=0"
    );
    return supabaseResponse;
  }

  if (!user) {
    if (isApiPath(pathname)) {
      const jsonUnauthorized = NextResponse.json(
        { error: "يرجى تسجيل الدخول للمتابعة." },
        { status: 401 }
      );
      return withRefreshedCookies(supabaseResponse, jsonUnauthorized);
    }

    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";

    const intendedTarget = sanitizeNextPath(`${pathname}${search}`, "/");
    if (intendedTarget !== "/") {
      loginUrl.searchParams.set("next", intendedTarget);
    }

    return withRefreshedCookies(
      supabaseResponse,
      NextResponse.redirect(loginUrl)
    );
  }

  supabaseResponse.headers.set(
    "Cache-Control",
    "private, no-store, max-age=0"
  );
  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
