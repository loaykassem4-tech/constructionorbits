"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  WifiOff,
} from "lucide-react";
import {
  signInWithPasswordAction,
  type AuthErrorKind,
} from "@/app/(auth)/actions";

export function LoginForm({
  nextPath,
  initialBanner,
}: {
  nextPath: string;
  initialBanner?: {
    variant: "error" | "success";
    message: string;
  } | null;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorState, setErrorState] = useState<{
    kind: AuthErrorKind;
    message: string;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    setErrorState(null);
    setSubmitting(true);

    try {
      const result = await signInWithPasswordAction({
        email,
        password,
        next: nextPath,
      });

      if (!result.ok) {
        setErrorState({
          kind: result.errorKind,
          message: result.message,
        });
        setSubmitting(false);
        return;
      }

      router.replace(result.redirectTo);
      router.refresh();
    } catch {
      setErrorState({
        kind: "network",
        message:
          "تعذر الاتصال بالخادم. يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى.",
      });
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-slate-900">تسجيل الدخول</h2>
        <p className="mt-1 text-xs text-slate-500">
          أدخل بريدك الإلكتروني الوظيفي وكلمة المرور للوصول إلى النظام.
        </p>
      </div>

      {initialBanner && !errorState ? (
        <div
          role={initialBanner.variant === "error" ? "alert" : "status"}
          className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs font-medium leading-relaxed ${
            initialBanner.variant === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-200 bg-amber-50 text-amber-950"
          }`}
        >
          {initialBanner.variant === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          )}
          <span>{initialBanner.message}</span>
        </div>
      ) : null}

      {errorState ? (
        <div
          role="alert"
          className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs font-medium leading-relaxed ${
            errorState.kind === "rate_limit"
              ? "border-amber-200 bg-amber-50 text-amber-950"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {errorState.kind === "network" ? (
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          ) : (
            <AlertCircle
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                errorState.kind === "rate_limit"
                  ? "text-amber-600"
                  : "text-red-600"
              }`}
            />
          )}
          <span>{errorState.message}</span>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label
            htmlFor="login-email"
            className="mb-1.5 block text-xs font-semibold text-slate-700"
          >
            البريد الإلكتروني
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="login-email"
              name="email"
              type="email"
              dir="ltr"
              autoComplete="email"
              required
              disabled={submitting}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.sa"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-10 pl-3.5 text-left text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-50"
            />
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-slate-700"
            >
              كلمة المرور
            </label>
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-sky-700 hover:text-sky-800"
            >
              نسيت كلمة المرور؟
            </Link>
          </div>
          <div className="relative">
            <Lock className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="login-password"
              name="password"
              type={showPassword ? "text" : "password"}
              dir="ltr"
              autoComplete="current-password"
              required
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

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>جارٍ التحقق وتسجيل الدخول...</span>
            </>
          ) : (
            <span>تسجيل الدخول</span>
          )}
        </button>
      </form>

      <p className="border-t border-slate-100 pt-4 text-center text-[11px] text-slate-400">
        الدخول مقتصر على الحسابات المصرح لها بدعوة من مدير النظام.
      </p>
    </div>
  );
}
