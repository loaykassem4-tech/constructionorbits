import { AlertTriangle } from "lucide-react";
import { AccountsWorkbookImporter } from "@/components/AccountsWorkbookImporter";
import { ErrorBanner } from "@/components/ErrorBanner";
import { WorkforceClient } from "@/components/WorkforceClient";
import { requirePermission } from "@/lib/auth";
import { getWorkforceDashboardData } from "@/lib/data";
import { getServerLocale } from "@/lib/i18n-server";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function WorkforcePage() {
  // Strictly restricted to admin, pm, finance (redirects site_engineer, 403 for tech_office/procurement)
  const [user, locale] = await Promise.all([
    requirePermission("workforce:read", {
      nextPath: "/workforce",
    }),
    getServerLocale(),
  ]);
  const isEn = locale === "en";

  const canWrite = hasPermission(user.role, "workforce:write");
  const data = await getWorkforceDashboardData(user);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          {isEn ? "Workforce & Loaded Payroll" : "العمالة والرواتب المحمّلة"}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {isEn
            ? "Manage temporary and permanent workforce, compute loaded rates (12/11), and post aggregate payroll totals to projects without exposing individual names in actual costs."
            : "إدارة سجل العمالة المؤقتة والدائمة وحساب التكلفة المحمّلة (12÷11) وترحيل إجماليات الأجور للمشاريع بخصوصية تامة وبدون أسماء فردية في التكاليف الفعلية."}
        </p>
      </div>

      {data.migrationPending ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-bold">Migration المرحلة 2 غير مطبّقة بعد</p>
            <p className="mt-1 text-xs">
              يرجى تطبيق الملف{" "}
              <code className="rounded bg-black/10 px-1.5 py-0.5">
                supabase/migrations/20261228000008_workforce_payroll.sql
              </code>{" "}
              على بيئة dev/staging لتفعيل جداول العمالة وكشوف الأجور.
            </p>
          </div>
        </div>
      ) : data.error ? (
        <ErrorBanner message={data.error} />
      ) : (
        <>
          {canWrite ? (
            <AccountsWorkbookImporter
              projects={data.projects}
              existingWorkers={data.workers}
            />
          ) : null}
          <WorkforceClient
            workers={data.workers}
            sheets={data.sheets}
            unallocatedCosts={data.unallocatedCosts}
            projects={data.projects}
            canWrite={canWrite}
          />
        </>
      )}
    </div>
  );
}
