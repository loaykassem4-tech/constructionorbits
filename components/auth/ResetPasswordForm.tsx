"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
} from "lucide-react";
import { updatePasswordAction } from "@/app/(auth)/actions";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function ResetPasswordForm({
  hasServerSession,
}: {
  hasServerSession: boolean;
}) {
  const router = useRouter();
  const [hashSessionReady, setHashSessionReady] = useState(false);
  const [hashChecked, setHashChecked] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sessionReady = hasServerSession || hashSessionReady;
  const checkingHash = !hasServerSession && !hashChecked;

  useEffect(() => {
    if (hasServerSession) {
      return;
    }

    // Support implicit #access_token=...&refresh_token=... email links from default Supabase templates
    let active = true;
    const establishFromUrl = async () => {
      try {
        const hash = window.location.hash.replace(/^#/, "");
        if (hash) {
          const params = new URLSearchParams(hash);
          const accessToken = params.get("access_token");
          const refreshToken = params.get("refresh_token");
          if (accessToken && refreshToken) {
            const supabase = createSupabaseBrowserClient();
            const { error: setSessionError } = await supabase.auth.setSession({
              access_token: accessToken,
              refresh_token: refreshToken,
            });
            if (!setSessionError && active) {
              window.history.replaceState(
                null,
                "",
                window.location.pathname + window.location.search
              );
              setHashSessionReady(true);
              setHashChecked(true);
              return;
            }
          }
        }
      } catch {
        // Handled by invalid state below
      }
      if (active) {
        setHashChecked(true);
      }
    };

    void establishFromUrl();
    return () => {
      active = false;
    };
  }, [hasServerSession]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    setError(null);
    setSubmitting(true);

    try {
      const result = await updatePasswordAction({
        password,
        confirmPassword,
      });

      if (!result.ok) {
        setError(result.message);
        setSubmitting(false);
        return;
      }

      router.replace(result.redirectTo);
      router.refresh();
    } catch {
      setError(
        "تعذر الاتصال بالخادم. يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى."
      );
      setSubmitting(false);
    }
  };

  if (checkingHash) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-center">
        <Loader2 className="h-6 w-6 animate-spin text-sky-600" />
        <p className="mt-3 text-xs font-medium text-slate-600">
          جارٍ التحقق من صلاحية رابط تعيين كلمة المرور...
        </p>
      </div>
    );
  }

  if (!sessionReady) {
    return (
      <div className="space-y-4">
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs font-medium leading-relaxed text-amber-950"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            رابط تعيين كلمة المرور غير صالح أو منتهي الصلاحية. يرجى طلب رابط
            جديد.
          </span>
        </div>
        <Link
          href="/forgot-password"
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          <span>طلب رابط جديد</span>
        </Link>
        <div className="text-center">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            <span>العودة إلى تسجيل الدخول</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-slate-900">
          تعيين كلمة مرور جديدة
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          اختر كلمة مرور قوية تتكون من 8 أحرف على الأقل لحماية حسابك.
        </p>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs font-medium text-red-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label
            htmlFor="new-password"
            className="mb-1.5 block text-xs font-semibold text-slate-700"
          >
            كلمة المرور الجديدة
          </label>
          <div className="relative">
            <Lock className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="new-password"
              type={showPassword ? "text" : "password"}
              dir="ltr"
              autoComplete="new-password"
              required
              minLength={8}
              disabled={submitting}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-10 pl-10 text-left text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-50"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              disabled={submitting}
              className="absolute top-1/2 left-2.5 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label={
                showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"
              }
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="confirm-new-password"
            className="mb-1.5 block text-xs font-semibold text-slate-700"
          >
            تأكيد كلمة المرور الجديدة
          </label>
          <div className="relative">
            <Lock className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="confirm-new-password"
              type={showPassword ? "text" : "password"}
              dir="ltr"
              autoComplete="new-password"
              required
              minLength={8}
              disabled={submitting}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-10 pl-3.5 text-left text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-50"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>جارٍ حفظ كلمة المرور...</span>
            </>
          ) : (
            <span>حفظ كلمة المرور الجديدة</span>
          )}
        </button>
      </form>
    </div>
  );
}
