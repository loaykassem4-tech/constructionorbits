import { requirePermission } from "@/lib/auth";
import { InspectionsClient, type BoqOption, type ProjectOption } from "@/components/InspectionsClient";
import {
  canRoleCreateInspection,
  getRiyadhTodayIso,
  INSPECTION_DISCIPLINES,
  INSPECTION_STATUSES,
  INSPECTION_TYPES,
  type InspectionRequestRow,
} from "@/lib/field-qa-types";
import { isValidUuid } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function InspectionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const profile = await requirePermission("inspections:read");
  const role = profile.role;
  const sp = await searchParams;

  const projectFilter = typeof sp.project === "string" && isValidUuid(sp.project) ? sp.project : "";
  const typeFilter =
    typeof sp.type === "string" &&
    (INSPECTION_TYPES as readonly string[]).includes(sp.type)
      ? sp.type
      : "";
  const statusFilter =
    typeof sp.status === "string" &&
    (INSPECTION_STATUSES as readonly string[]).includes(sp.status)
      ? sp.status
      : "";
  const disciplineFilter =
    typeof sp.discipline === "string" &&
    (INSPECTION_DISCIPLINES as readonly string[]).includes(sp.discipline)
      ? sp.discipline
      : "";
  const rawPage = typeof sp.page === "string" ? Number.parseInt(sp.page, 10) : 1;
  const currentPage = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const from = (currentPage - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  const supabase = await createSupabaseServerClient();

  const [projectsRes, boqRes] = await Promise.all([
    supabase.rpc("get_daily_log_projects"),
    supabase.rpc("get_daily_log_boq_options"),
  ]);

  let query = supabase
    .from("inspection_requests")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (projectFilter) query = query.eq("project_id", projectFilter);
  if (typeFilter) query = query.eq("request_type", typeFilter);
  if (statusFilter) query = query.eq("status", statusFilter);
  if (disciplineFilter) query = query.eq("discipline", disciplineFilter);

  const listRes = await query;
  const rows = (listRes.data ?? []) as InspectionRequestRow[];

  const linkedRevIds = rows
    .map((r) => r.drawing_revision_id)
    .filter((v): v is string => Boolean(v));
  const supersededRevisionIds: string[] = [];
  if (linkedRevIds.length > 0) {
    const revRes = await supabase
      .from("submittal_revisions")
      .select("id, status")
      .in("id", linkedRevIds);
    for (const r of (revRes.data ?? []) as Array<{ id: string; status: string }>) {
      if (r.status === "superseded") supersededRevisionIds.push(r.id);
    }
  }

  return (
    <InspectionsClient
      rows={rows}
      supersededRevisionIds={supersededRevisionIds}
      totalCount={listRes.count ?? 0}
      currentPage={currentPage}
      pageSize={PAGE_SIZE}
      projects={(projectsRes.data ?? []) as ProjectOption[]}
      boqOptions={(boqRes.data ?? []) as BoqOption[]}
      riyadhToday={getRiyadhTodayIso()}
      canCreate={canRoleCreateInspection(role)}
      loadError={
        listRes.error
          ? "تعذر تحميل سجل طلبات الفحص. تأكد من تطبيق ترحيل Phase 8A."
          : null
      }
    />
  );
}
