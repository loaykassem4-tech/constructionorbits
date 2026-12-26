import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/LoginForm";
import { AUTH_ERROR_MESSAGES_AR, getCurrentUserProfile } from "@/lib/auth";
import { sanitizeNextPath } from "@/lib/permissions";

export const dynamic = "force-dynamic";

function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === "string" ? value : null;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const safeNext = sanitizeNextPath(firstParam(params.next), "/");

  // Only redirect away from /login if the user already has an ACTIVE valid profile
  // (avoids redirect loops for inactive or missing profiles).
  const resolution = await getCurrentUserProfile();
  if (resolution.status === "active") {
    redirect(safeNext);
  }

  const reason = firstParam(params.reason);
  const reset = firstParam(params.reset);
  const configErr = firstParam(params.error);

  let initialBanner: { variant: "error" | "success"; message: string } | null =
    null;

  if (reset === "success") {
    initialBanner = {
      variant: "success",
      message: "تم تعيين كلمة المرور الجديدة بنجاح. يمكنك الآن تسجيل الدخول.",
    };
  } else if (reason === "inactive") {
    initialBanner = {
      variant: "error",
      message: AUTH_ERROR_MESSAGES_AR.inactive,
    };
  } else if (reason === "missing_profile") {
    initialBanner = {
      variant: "error",
      message: AUTH_ERROR_MESSAGES_AR.missing_profile,
    };
  } else if (reason === "invalid_link") {
    initialBanner = {
      variant: "error",
      message:
        "رابط المصادقة غير صالح أو انتهت صلاحيته. يرجى طلب رابط جديد.",
    };
  } else if (configErr === "config") {
    initialBanner = {
      variant: "error",
      message: "إعدادات الاتصال بالمصادقة على الخادم غير مكتملة.",
    };
  }

  return <LoginForm nextPath={safeNext} initialBanner={initialBanner} />;
}
