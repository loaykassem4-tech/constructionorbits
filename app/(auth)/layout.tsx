import { Building2 } from "lucide-react";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#0F172A] px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-md">
        {/* Brand Identity */}
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
            <Building2 className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-bold tracking-tight text-white">
            كونستراكشن أوربتس — Construction Orbits
          </h1>
          <p className="mt-1 text-xs font-medium text-slate-400">
            لوحة إدارة العمليات التنفيذية والأعمال الكهروميكانيكية
          </p>
        </div>

        {/* Auth Card */}
        <div className="mt-7 rounded-2xl border border-slate-800 bg-white p-6 shadow-2xl sm:p-8">
          {children}
        </div>

        <p className="mt-6 text-center text-xs text-slate-400">
          المملكة العربية السعودية • التوقيت: الرياض (Asia/Riyadh) • العملة: ريال
          سعودي (SAR)
        </p>
      </div>
    </div>
  );
}
