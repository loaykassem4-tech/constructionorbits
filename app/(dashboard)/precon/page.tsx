import { PreconPipelineClient } from "@/components/PreconPipelineClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayIso } from "@/lib/field-qa-types";
import type { PreconStudyRow } from "@/lib/precon-types";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PreconPage() {
  await requirePermission("precon:read", { nextPath: "/precon" });
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("precon_studies")
    .select("*")
    .order("updated_at", { ascending: false });

  return (
    <PreconPipelineClient
      studies={(data ?? []) as PreconStudyRow[]}
      riyadhToday={getRiyadhTodayIso()}
      loadError={
        error
          ? "تعذر تحميل دراسات ما قبل التنفيذ. تأكد من تطبيق الترحيل 000024 و000025."
          : null
      }
    />
  );
}
