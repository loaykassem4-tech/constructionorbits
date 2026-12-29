import { AlertTriangle } from "lucide-react";
import { AccountsWorkbookImporter } from "@/components/AccountsWorkbookImporter";
import { CustodiesClient } from "@/components/CustodiesClient";
import { ErrorBanner } from "@/components/ErrorBanner";
import { requirePermission } from "@/lib/auth";
import { getCustodiesDashboardData } from "@/lib/data";
import { getServerLocale } from "@/lib/i18n-server";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function CustodiesPage() {
  // Strictly restricted to admin, pm, finance
  const [user, locale] = await Promise.all([
    requirePermission("custodies:read", {
      nextPath: "/custodies",
    }),
    getServerLocale(),
  ]);
  const isEn = locale === "en";

  const canWrite = hasPermission(user.role, "custodies:write");
  const data = await getCustodiesDashboardData(user);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          {isEn
            ? "Custodies & Payment Source Separation"
            : "العُهَد وفصل مصدر الدفع"}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {isEn
            ? "Manage supervisor cash custodies, field expenses with VAT handling, and cash-only payroll settlements without double-counting cost."
            : "إدارة العُهَد النقدية للمشرفين، تسجيل المصروفات الميدانية مع معالجة الضريبة، وسداد كشوف الأجور المعتمدة كحركة كاش فقط بدون تكرار التكلفة."}
        </p>
      </div>

      {data.migrationPending ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-bold">Migration المرحلة 3 غير مطبّقة بعد</p>
            <p className="mt-1 text-xs">
              يرجى تطبيق الملف{" "}
              <code className="rounded bg-black/10 px-1.5 py-0.5">
                supabase/migrations/20261228000009_custodies_payment_source.sql
              </code>{" "}
              على بيئة dev/staging لتفعيل جداول العُهَد ودفتر الحركات.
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
              existingHolders={data.holders}
            />
          ) : null}
          <CustodiesClient
            holders={data.holders}
            ledger={data.ledger}
            approvedSheets={data.approvedSheets}
            projects={data.projects}
            canWrite={canWrite}
          />
        </>
      )}
    </div>
  );
}
