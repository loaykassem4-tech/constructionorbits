import { notFound } from "next/navigation";
import {
  PreconWorkspaceClient,
  type CatalogPriceOption,
} from "@/components/PreconWorkspaceClient";
import type { AttachmentRecord } from "@/lib/attachment-types";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayIso } from "@/lib/field-qa-types";
import { isValidUuid } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import type {
  PreconAssumptionRow,
  PreconClarificationRow,
  PreconCostItemRow,
  PreconMethodStatementRow,
  PreconMethodTemplateRow,
  PreconStudyRow,
} from "@/lib/precon-types";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PreconDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("precon:read");
  const { id } = await params;

  if (!isValidUuid(id)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data: studyData, error: studyErr } = await supabase
    .from("precon_studies")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (studyErr || !studyData) notFound();

  const [clarRes, assumpRes, costRes, msRes, tmplRes, attRes, catRes] =
    await Promise.all([
      supabase
        .from("precon_clarifications")
        .select("*")
        .eq("study_id", id)
        .order("created_at", { ascending: true }),
      supabase
        .from("precon_assumptions_log")
        .select("*")
        .eq("study_id", id)
        .order("created_at", { ascending: true }),
      supabase
        .from("precon_cost_items")
        .select("*")
        .eq("study_id", id)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("precon_method_statements")
        .select("*")
        .eq("study_id", id)
        .order("created_at", { ascending: true }),
      supabase
        .from("precon_method_templates")
        .select("*")
        .eq("is_active", true)
        .order("trade", { ascending: true }),
      supabase
        .from("attachments")
        .select("*")
        .eq("entity_type", "precon_study")
        .eq("entity_id", id)
        .eq("status", "ready")
        .is("deleted_at", null)
        .order("created_at", { ascending: false }),
      supabase
        .from("material_price_catalog")
        .select("id, item_code, name_ar, name_en, unit, unit_price")
        .eq("is_active", true)
        .order("item_code", { ascending: true })
        .limit(200),
    ]);

  return (
    <PreconWorkspaceClient
      study={studyData as PreconStudyRow}
      clarifications={(clarRes.data ?? []) as PreconClarificationRow[]}
      assumptions={(assumpRes.data ?? []) as PreconAssumptionRow[]}
      costItems={(costRes.data ?? []) as PreconCostItemRow[]}
      methodStatements={(msRes.data ?? []) as PreconMethodStatementRow[]}
      templates={(tmplRes.data ?? []) as PreconMethodTemplateRow[]}
      attachments={(attRes.data ?? []) as AttachmentRecord[]}
      catalogPrices={(catRes.data ?? []) as CatalogPriceOption[]}
      userRole={user.role}
      currentUserId={user.id}
      canApprove={hasPermission(user.role, "precon:approve")}
      riyadhToday={getRiyadhTodayIso()}
    />
  );
}
