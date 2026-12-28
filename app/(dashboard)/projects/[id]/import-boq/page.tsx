import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { BoqImporterClient } from "@/components/BoqImporterClient";
import { ErrorBanner } from "@/components/ErrorBanner";
import { requirePermission } from "@/lib/auth";
import { getProjectBoqImportContext } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function ImportBoqPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const user = await requirePermission("boq:import", {
    nextPath: `/projects/${id}/import-boq`,
  });

  const result = await getProjectBoqImportContext(user, id);

  if (result.notFound) {
    notFound();
  }

  if (result.error || !result.context) {
    return (
      <div className="space-y-6">
        <Link
          href={`/projects/${id}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-accent"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى المشروع</span>
        </Link>
        <ErrorBanner
          message={
            result.error ??
            "تعذر تحميل بيانات المشروع لاستيراد جدول الكميات حالياً."
          }
        />
      </div>
    );
  }

  return <BoqImporterClient context={result.context} />;
}
