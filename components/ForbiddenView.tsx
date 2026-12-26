import Link from "next/link";
import { ShieldAlert, ArrowRight } from "lucide-react";

export function ForbiddenView({
  backHref = "/",
  backLabel = "العودة إلى لوحة العمليات",
}: {
  backHref?: string;
  backLabel?: string;
}) {
  return (
    <div className="flex min-h-[65vh] flex-col items-center justify-center px-4 py-12 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200">
        <ShieldAlert className="h-8 w-8" />
      </div>
      <p className="mt-5 text-xs font-bold tracking-wider text-red-600">
        رمز الخطأ 403
      </p>
      <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900">
        غير مصرح بالوصول إلى هذه الصفحة
      </h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-500">
        ليس لدى دورك الوظيفي الحالي الصلاحية اللازمة لعرض هذا القسم أو تنفيذ هذا
        الإجراء. إذا كنت تعتقد أن هذا خطأ، يرجى التواصل مع مدير النظام.
      </p>
      <div className="mt-6">
        <Link
          href={backHref}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-slate-800"
        >
          <ArrowRight className="h-4 w-4" />
          <span>{backLabel}</span>
        </Link>
      </div>
    </div>
  );
}
