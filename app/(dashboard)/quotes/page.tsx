import { ExternalLink, Info } from "lucide-react";
import { ErrorBanner } from "@/components/ErrorBanner";
import { Pagination } from "@/components/Pagination";
import { QuotesTableDrawer } from "@/components/QuotesTableDrawer";
import { requirePermission } from "@/lib/auth";
import { getQuoteAuditReportsPage } from "@/lib/data";
import { getServerLocale } from "@/lib/i18n-server";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

function parsePage(value: string | string[] | undefined): number {
  const str = Array.isArray(value) ? value[0] : value;
  const num = Number(str);
  return Number.isInteger(num) && num > 0 ? num : 1;
}

function getSafeQuoteAuditUrl(): string | null {
  const raw = process.env.N8N_QUOTE_AUDIT_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export default async function QuotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [user, locale] = await Promise.all([
    requirePermission("quotes:read", {
      nextPath: "/quotes",
    }),
    getServerLocale(),
  ]);
  const isEn = locale === "en";
  const canWriteQuotes = hasPermission(user.role, "quotes:write");

  const params = await searchParams;
  const page = parsePage(params.page);
  const quoteAuditUrl = getSafeQuoteAuditUrl();

  const { reports, totalCount, pageSize, error } =
    await getQuoteAuditReportsPage(user, {
      page,
      pageSize: 20,
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {isEn ? "Quote Reviews" : "مراجعة عروض الأسعار"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEn
              ? "Arithmetic audit reports, 15% VAT verification, and technical notes (SAR)."
              : "تقارير التدقيق الحسابي وفحص ضريبة القيمة المضافة (15%) والملاحظات الفنية (بالريال السعودي SAR)."}
          </p>
        </div>

        {canWriteQuotes ? (
          quoteAuditUrl ? (
            <a
              href={quoteAuditUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
            >
              <span>{isEn ? "Audit New Quote" : "مراجعة عرض سعر جديد"}</span>
              <ExternalLink className="h-4 w-4" />
            </a>
          ) : (
            <div className="inline-flex items-center gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <Info className="h-4 w-4 shrink-0 text-warning" />
              <span>
                {isEn
                  ? "New quote audit form URL is not configured yet."
                  : "رابط نموذج مراجعة عرض سعر جديد غير مهيأ حالياً."}
              </span>
            </div>
          )
        ) : null}
      </div>

      {error ? (
        <ErrorBanner message={error} />
      ) : (
        <>
          <QuotesTableDrawer reports={reports} />
          <Pagination
            currentPage={page}
            totalCount={totalCount}
            pageSize={pageSize}
            buildHref={(nextPage) =>
              nextPage > 1 ? `/quotes?page=${nextPage}` : "/quotes"
            }
          />
        </>
      )}
    </div>
  );
}
