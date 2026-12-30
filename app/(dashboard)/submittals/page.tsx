import {
  SubmittalsClient,
  type SubmittalListProjectOption,
  type SubmittalRegisterItem,
} from "@/components/SubmittalsClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayIso } from "@/lib/field-qa-types";
import { isValidUuid } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import {
  SUBMITTAL_DISCIPLINES,
  SUBMITTAL_REVISION_STATUSES,
  SUBMITTAL_TYPES,
  type SubmittalRevisionRow,
  type SubmittalRow,
} from "@/lib/submittals";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function SubmittalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const profile = await requirePermission("submittals:read");
  const sp = await searchParams;

  const projectFilter =
    typeof sp.project === "string" && isValidUuid(sp.project) ? sp.project : "";
  const typeFilter =
    typeof sp.type === "string" &&
    (SUBMITTAL_TYPES as readonly string[]).includes(sp.type)
      ? sp.type
      : "";
  const disciplineFilter =
    typeof sp.discipline === "string" &&
    (SUBMITTAL_DISCIPLINES as readonly string[]).includes(sp.discipline)
      ? sp.discipline
      : "";
  const statusFilter =
    typeof sp.status === "string" &&
    (SUBMITTAL_REVISION_STATUSES as readonly string[]).includes(sp.status)
      ? sp.status
      : "";

  const supabase = await createSupabaseServerClient();

  const [projectsRes, flagsRes] = await Promise.all([
    supabase.rpc("get_daily_log_projects"),
    supabase.rpc("get_submittal_newer_review_flags", {
      p_project_id: projectFilter || null,
    }),
  ]);

  let query = supabase
    .from("submittals")
    .select("*")
    .order("created_at", { ascending: false });

  if (projectFilter) query = query.eq("project_id", projectFilter);
  if (typeFilter) query = query.eq("submittal_type", typeFilter);
  if (disciplineFilter) query = query.eq("discipline", disciplineFilter);

  const subRes = await query;
  const submittals = (subRes.data ?? []) as SubmittalRow[];

  const revsBySubmittal = new Map<string, SubmittalRevisionRow>();
  if (submittals.length > 0) {
    const revRes = await supabase
      .from("submittal_revisions")
      .select("*")
      .in(
        "submittal_id",
        submittals.map((s) => s.id)
      )
      .order("revision_no", { ascending: false });

    for (const r of (revRes.data ?? []) as SubmittalRevisionRow[]) {
      if (!revsBySubmittal.has(r.submittal_id)) {
        revsBySubmittal.set(r.submittal_id, r);
      }
    }
  }

  const flagMap = new Map<string, boolean>();
  for (const f of (flagsRes.data ?? []) as Array<{
    submittal_id: string;
    has_newer_under_review: boolean;
  }>) {
    flagMap.set(f.submittal_id, Boolean(f.has_newer_under_review));
  }

  let items: SubmittalRegisterItem[] = submittals.map((submittal) => ({
    submittal,
    latestRevision: revsBySubmittal.get(submittal.id) ?? null,
    hasNewerUnderReview: flagMap.get(submittal.id) ?? false,
  }));

  if (statusFilter) {
    items = items.filter((i) => i.latestRevision?.status === statusFilter);
  }

  return (
    <SubmittalsClient
      items={items}
      projects={(projectsRes.data ?? []) as SubmittalListProjectOption[]}
      riyadhToday={getRiyadhTodayIso()}
      canCreate={hasPermission(profile.role, "submittals:write")}
      isSiteEngineer={profile.role === "site_engineer"}
      loadError={
        subRes.error
          ? "تعذر تحميل سجل المخططات واعتمادات المواد. تأكد من تطبيق ترحيل 000023."
          : null
      }
    />
  );
}
