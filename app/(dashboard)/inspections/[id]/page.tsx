import Link from "next/link";
import { notFound } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { InspectionDetailClient } from "@/components/InspectionDetailClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayIso, type InspectionRequestRow } from "@/lib/field-qa-types";
import { isValidUuid } from "@/lib/format";
import { tFieldQa } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function InspectionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const profile = await requirePermission("inspections:read");
  const role = profile.role;
  const userId = profile.id;
  const { id } = await params;

  if (!isValidUuid(id)) {
    notFound();
  }

  const supabase = await createSupabaseServerClient();
  const [{ data, error }, projectsRes, successorRes] = await Promise.all([
    supabase.from("inspection_requests").select("*").eq("id", id).maybeSingle(),
    supabase.rpc("get_daily_log_projects"),
    supabase
      .from("inspection_requests")
      .select("id", { count: "exact", head: true })
      .eq("previous_revision_id", id),
  ]);

  if (error || !data) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border bg-card p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-amber-600" />
        <h1 className="mt-3 text-base font-bold text-foreground">
          {tFieldQa("permission_denied_title")}
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          {tFieldQa("permission_denied_desc")}
        </p>
        <Link
          href="/inspections"
          className="mt-4 inline-flex rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
        >
          العودة إلى سجل طلبات الفحص
        </Link>
      </div>
    );
  }

  const row = data as InspectionRequestRow;
  const projects = (projectsRes.data ?? []) as Array<{
    id: string;
    project_code: string;
    name: string;
  }>;
  const proj = projects.find((p) => p.id === row.project_id);
  const projectLabel = proj ? `${proj.project_code} — ${proj.name}` : row.project_id;

  return (
    <InspectionDetailClient
      row={row}
      projectLabel={projectLabel}
      currentUserId={userId}
      userRole={role}
      riyadhToday={getRiyadhTodayIso()}
      hasSuccessor={(successorRes.count ?? 0) > 0}
    />
  );
}
