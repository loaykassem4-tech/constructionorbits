import { notFound } from "next/navigation";
import { GuaranteeDetailClient } from "@/components/GuaranteeDetailClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayISO, isValidUuid } from "@/lib/format";
import {
  canRoleCloseGuarantee,
  canRoleManageCompanyInsurance,
  canRoleManageProjectGuarantee,
  canRoleUploadGuaranteeAttachment,
  type GuaranteeExtensionRow,
  type GuaranteeInsuranceRow,
} from "@/lib/guarantees";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function GuaranteeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("guarantee:read");
  const { id } = await params;
  if (!isValidUuid(id)) notFound();

  const supabase = await createSupabaseServerClient();
  const [recordRes, extRes, replacingRes, attCountRes] = await Promise.all([
    supabase
      .from("project_guarantees_insurances")
      .select("*")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("guarantee_extensions")
      .select("*")
      .eq("guarantee_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("project_guarantees_insurances")
      .select("id, reference_no")
      .eq("replaces_id", id)
      .maybeSingle(),
    supabase
      .from("attachments")
      .select("id", { count: "exact", head: true })
      .eq("entity_type", "guarantee_insurance")
      .eq("entity_id", id)
      .eq("status", "ready")
      .is("deleted_at", null),
  ]);

  if (recordRes.error || !recordRes.data) notFound();
  const record = recordRes.data as GuaranteeInsuranceRow;

  const [projRes, scRes, replacedRes] = await Promise.all([
    record.project_id
      ? supabase
          .from("projects")
          .select("project_code, name")
          .eq("id", record.project_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    record.subcontract_id
      ? supabase
          .from("subcontractor_contracts")
          .select("contract_no, subcontractor_name")
          .eq("id", record.subcontract_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    record.replaces_id
      ? supabase
          .from("project_guarantees_insurances")
          .select("id, reference_no")
          .eq("id", record.replaces_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const isCompanyLevel = record.project_id === null;
  const projectLabel = projRes.data
    ? `${projRes.data.project_code} — ${projRes.data.name}`
    : null;
  const subcontractLabel = scRes.data
    ? `${scRes.data.contract_no} — ${scRes.data.subcontractor_name}`
    : null;

  return (
    <GuaranteeDetailClient
      record={record}
      extensions={(extRes.data ?? []) as GuaranteeExtensionRow[]}
      projectLabel={projectLabel}
      subcontractLabel={subcontractLabel}
      replacedRef={
        replacedRes.data
          ? (replacedRes.data as { id: string; reference_no: string })
          : null
      }
      replacingRecord={
        replacingRes.data
          ? (replacingRes.data as { id: string; reference_no: string })
          : null
      }
      readyAttachmentCount={attCountRes.count ?? 0}
      currentUserId={user.id}
      userRole={user.role}
      canManage={
        isCompanyLevel
          ? canRoleManageCompanyInsurance(user.role)
          : canRoleManageProjectGuarantee(user.role)
      }
      canClose={canRoleCloseGuarantee(user.role)}
      canUploadAttachment={canRoleUploadGuaranteeAttachment(
        user.role,
        isCompanyLevel
      )}
      todayIso={getRiyadhTodayISO()}
    />
  );
}
