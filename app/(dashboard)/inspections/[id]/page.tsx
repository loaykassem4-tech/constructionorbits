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

  let drawingOptions: Array<{
    revisionId: string;
    submittalId: string;
    label: string;
    status: string;
  }> = [];
  let linkedDrawing: {
    revisionId: string;
    submittalId: string;
    submittalNo: string;
    revisionCode: string;
    status: string;
  } | null = null;

  if (row.request_type === "WIR") {
    const sdRes = await supabase
      .from("submittals")
      .select("id, submittal_no, title")
      .eq("project_id", row.project_id)
      .eq("submittal_type", "SD")
      .order("submittal_no", { ascending: true });

    const sds = (sdRes.data ?? []) as Array<{
      id: string;
      submittal_no: string;
      title: string;
    }>;
    const sdMap = new Map(sds.map((s) => [s.id, s]));

    if (sds.length > 0) {
      const revRes = await supabase
        .from("submittal_revisions")
        .select("id, submittal_id, revision_code, status, revision_no")
        .in(
          "submittal_id",
          sds.map((s) => s.id)
        )
        .order("revision_no", { ascending: false });

      const revs = (revRes.data ?? []) as Array<{
        id: string;
        submittal_id: string;
        revision_code: string;
        status: string;
      }>;

      drawingOptions = revs.map((r) => {
        const s = sdMap.get(r.submittal_id);
        return {
          revisionId: r.id,
          submittalId: r.submittal_id,
          label: `${s?.submittal_no ?? "SD"} (${r.revision_code}) — ${s?.title ?? ""}`,
          status: r.status,
        };
      });

      if (row.drawing_revision_id) {
        const matched = revs.find((r) => r.id === row.drawing_revision_id);
        if (matched) {
          const s = sdMap.get(matched.submittal_id);
          linkedDrawing = {
            revisionId: matched.id,
            submittalId: matched.submittal_id,
            submittalNo: s?.submittal_no ?? "SD",
            revisionCode: matched.revision_code,
            status: matched.status,
          };
        }
      }
    }
  }

  return (
    <InspectionDetailClient
      row={row}
      projectLabel={projectLabel}
      currentUserId={userId}
      userRole={role}
      riyadhToday={getRiyadhTodayIso()}
      hasSuccessor={(successorRes.count ?? 0) > 0}
      drawingOptions={drawingOptions}
      linkedDrawing={linkedDrawing}
    />
  );
}
