import { AddMaterialPriceModal } from "@/components/AddMaterialPriceModal";
import { ErrorBanner } from "@/components/ErrorBanner";
import { MaterialCatalogClient } from "@/components/MaterialCatalogClient";
import { requirePermission } from "@/lib/auth";
import { getMaterialPriceCatalog } from "@/lib/data";
import { getRiyadhTodayISO } from "@/lib/format";
import { getServerLocale } from "@/lib/i18n-server";

export const dynamic = "force-dynamic";

const CATALOG_WRITE_ROLES = new Set(["admin", "procurement", "tech_office"]);

export default async function MaterialsCatalogPage() {
  const [user, locale] = await Promise.all([
    requirePermission("projects:read", {
      nextPath: "/materials",
    }),
    getServerLocale(),
  ]);
  const isEn = locale === "en";

  const canWrite = CATALOG_WRITE_ROLES.has(user.role);
  const { items, error } = await getMaterialPriceCatalog(user);
  const defaultDate = getRiyadhTodayISO();

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {isEn ? "Material Price Catalog" : "كتالوج أسعار المواد"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEn
              ? "Dated reference log of approved material prices for cost estimation and price drift detection."
              : "سجل مرجعي مؤرخ لأسعار المواد المعتمدة لتسعير تحليلات التكلفة وكشف تغير الأسعار (Price Drift)."}
          </p>
        </div>
        {canWrite ? <AddMaterialPriceModal defaultDate={defaultDate} /> : null}
      </div>

      {error ? (
        <ErrorBanner message={error} />
      ) : (
        <MaterialCatalogClient
          items={items}
          canWrite={canWrite}
          defaultDate={defaultDate}
        />
      )}
    </div>
  );
}
