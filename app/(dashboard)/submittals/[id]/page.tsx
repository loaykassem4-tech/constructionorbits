import Link from "next/link";
import { notFound } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { SubmittalDetailClient } from "@/components/SubmittalDetailClient";
import type { AttachmentRecord } from "@/lib/attachment-types";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayIso } from "@/lib/field-qa-types";
import { isValidUuid } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import type { SubmittalRevisionRow, SubmittalRow } from "@/lib/submittals";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function SubmittalDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const profile = await requirePermission("submittals:read");
  const { id } = await params;

  if (!isValidUuid(id)) {
    notFound();
  }

  const supabase = await createSupabaseServerClient();
  const [{ data: subData, error: subErr }, projectsRes] = await Promise.all([
    supabase.from("submittals").select("*").eq("id", id).maybeSingle(),
    supabase.rpc("get_daily_log_projects"),
  ]);

  if (subErr || !subData) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border bg-card p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-amber-600" />
        <h1 className="mt-3 text-base font-bold text-foreground">
          غير متاح أو خارج نطاق صلاحياتك
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          لا يمكن عرض هذا الاعتماد أو أنه لا يحتوي على إصدار معتمد بعد.
        </p>
        <Link
          href="/submittals"
          className="mt-4 inline-flex rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
        >
          العودة إلى سجل المخططات والاعتمادات
        </Link>
      </div>
    );
  }

  const submittal = subData as SubmittalRow;

  const [revsRes, flagsRes] = await Promise.all([
    supabase
      .from("submittal_revisions")
      .select("*")
      .eq("submittal_id", submittal.id)
      .order("revision_no", { ascending: false }),
    supabase.rpc("get_submittal_newer_review_flags", {
      p_project_id: submittal.project_id,
    }),
  ]);

  const revisions = (revsRes.data ?? []) as SubmittalRevisionRow[];

  const attachmentsByRevision: Record<string, AttachmentRecord[]> = {};
  if (revisions.length > 0) {
    const attRes = await supabase
      .from("attachments")
      .select("*")
      .eq("entity_type", "submittal_revision")
      .in(
        "entity_id",
        revisions.map((r) => r.id)
      )
      .eq("status", "ready")
      .is("deleted_at", null)
      .order("created_at", { ascending: false });

    for (const att of (attRes.data ?? []) as AttachmentRecord[]) {
      const list = attachmentsByRevision[att.entity_id] ?? [];
      list.push(att);
      attachmentsByRevision[att.entity_id] = list;
    }
  }

  const flagRow = (
    (flagsRes.data ?? []) as Array<{
      submittal_id: string;
      has_newer_under_review: boolean;
    }>
  ).find((f) => f.submittal_id === submittal.id);

  const projects = (projectsRes.data ?? []) as Array<{
    id: string;
    project_code: string;
    name: string;
  }>;
  const proj = projects.find((p) => p.id === submittal.project_id);
  const projectLabel = proj
    ? `${proj.project_code} — ${proj.name}`
    : submittal.project_id;

  return (
    <SubmittalDetailClient
      submittal={submittal}
      revisions={revisions}
      attachmentsByRevision={attachmentsByRevision}
      projectLabel={projectLabel}
      userRole={profile.role}
      canWrite={hasPermission(profile.role, "submittals:write")}
      canDecide={hasPermission(profile.role, "submittals:decide")}
      hasNewerUnderReview={Boolean(flagRow?.has_newer_under_review)}
      riyadhToday={getRiyadhTodayIso()}
    />
  );
}
