import {
  DelaysClient,
  type DelayChangeOrderOption,
  type DelayProjectOption,
} from "@/components/DelaysClient";
import { requirePermission } from "@/lib/auth";
import {
  DELAY_CAUSE_CATEGORIES,
  DELAY_RECORD_TYPES,
  DELAY_STATUSES,
  canRoleCreateDelay,
  canRoleManageEot,
  getRiyadhTodayIso,
  type ProjectDelayRow,
} from "@/lib/field-qa-types";
import { isValidUuid } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function DelaysPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const profile = await requirePermission("delays:read");
  const role = profile.role;
  const sp = await searchParams;

  const projectFilter =
    typeof sp.project === "string" && isValidUuid(sp.project) ? sp.project : "";
  const typeFilter =
    typeof sp.type === "string" &&
    (DELAY_RECORD_TYPES as readonly string[]).includes(sp.type)
      ? sp.type
      : "";
  const statusFilter =
    typeof sp.status === "string" &&
    (DELAY_STATUSES as readonly string[]).includes(sp.status)
      ? sp.status
      : "";
  const causeFilter =
    typeof sp.cause === "string" &&
    (DELAY_CAUSE_CATEGORIES as readonly string[]).includes(sp.cause)
      ? sp.cause
      : "";
  const rawPage =
    typeof sp.page === "string" ? Number.parseInt(sp.page, 10) : 1;
  const currentPage = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const from = (currentPage - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  const supabase = await createSupabaseServerClient();
  const canLinkCo = canRoleManageEot(role);

  const [projectsRes, cosRes] = await Promise.all([
    supabase.rpc("get_daily_log_projects"),
    canLinkCo
      ? supabase
          .from("change_orders")
          .select("id, project_id, co_number, description")
          .order("co_number", { ascending: true })
      : Promise.resolve({ data: [] as DelayChangeOrderOption[] }),
  ]);

  let query = supabase
    .from("project_delays")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (projectFilter) query = query.eq("project_id", projectFilter);
  if (typeFilter) query = query.eq("record_type", typeFilter);
  if (statusFilter) query = query.eq("status", statusFilter);
  if (causeFilter) query = query.eq("cause_category", causeFilter);

  const listRes = await query;

  return (
    <DelaysClient
      rows={(listRes.data ?? []) as ProjectDelayRow[]}
      totalCount={listRes.count ?? 0}
      currentPage={currentPage}
      pageSize={PAGE_SIZE}
      projects={(projectsRes.data ?? []) as DelayProjectOption[]}
      changeOrders={(cosRes.data ?? []) as DelayChangeOrderOption[]}
      riyadhToday={getRiyadhTodayIso()}
      canCreate={canRoleCreateDelay(role)}
      canLinkChangeOrder={canLinkCo}
      loadError={
        listRes.error
          ? "تعذر تحميل سجل التأخيرات والتمديد. تأكد من تطبيق ترحيل Phase 8A."
          : null
      }
    />
  );
}
