import { notFound } from "next/navigation";
import { SubcontractDetailClient } from "@/components/SubcontractDetailClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayISO, isValidUuid } from "@/lib/format";
import type { GuaranteeInsuranceRow } from "@/lib/guarantees";
import { hasPermission } from "@/lib/permissions";
import type {
  SubcontractVariationRow,
  SubcontractorAdvanceRow,
  SubcontractorContractLineRow,
  SubcontractorContractRow,
  SubcontractorIpcRow,
  SubcontractorRetentionReleaseRow,
  SubcontractorVsClientComparisonRow,
} from "@/lib/subcontracts";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function SubcontractDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("subcontract:read");
  const { id } = await params;
  if (!isValidUuid(id)) notFound();

  const supabase = await createSupabaseServerClient();
  const [
    contractRes,
    linesRes,
    advRes,
    relRes,
    vosRes,
    ipcsRes,
  ] = await Promise.all([
    supabase
      .from("subcontractor_contracts")
      .select("*")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("subcontractor_contract_lines")
      .select("*")
      .eq("contract_id", id)
      .order("created_at", { ascending: true }),
    supabase
      .from("subcontractor_advances")
      .select("*")
      .eq("contract_id", id)
      .order("advance_date", { ascending: false }),
    supabase
      .from("subcontractor_retention_releases")
      .select("*")
      .eq("contract_id", id)
      .order("release_date", { ascending: false }),
    supabase
      .from("subcontract_variations")
      .select("*")
      .eq("contract_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("subcontractor_ipcs")
      .select("*")
      .eq("contract_id", id)
      .order("ipc_number", { ascending: false }),
  ]);

  if (contractRes.error || !contractRes.data) notFound();
  const contract = contractRes.data as SubcontractorContractRow;

  const [projRes, compRes, boqRes, apgRes, subsRes] = await Promise.all([
    supabase
      .from("projects")
      .select("project_code, name")
      .eq("id", contract.project_id)
      .maybeSingle(),
    supabase
      .from("v_subcontractor_vs_client_ipc_comparison")
      .select("*")
      .eq("project_id", contract.project_id),
    supabase
      .from("boq_items")
      .select("line_uid, item_code, title, unit, version_number")
      .eq("project_id", contract.project_id)
      .order("item_code", { ascending: true }),
    supabase
      .from("project_guarantees_insurances")
      .select("id, record_type, direction, category, subcontract_id, status, expiry_date, amount_sar")
      .eq("subcontract_id", contract.id)
      .eq("record_type", "bank_guarantee")
      .eq("direction", "received_from_subcontractor")
      .eq("category", "advance_payment")
      .eq("status", "active"),
    supabase
      .from("subcontractors")
      .select("id, name_ar, name_en, vat_number")
      .eq("is_active", true)
      .order("name_ar", { ascending: true }),
  ]);

  const rawBoqs = (boqRes.data ?? []) as Array<{
    line_uid: string;
    item_code: string;
    title: string;
    unit: string | null;
    version_number: number;
  }>;
  const maxVer = rawBoqs.reduce((m, b) => Math.max(m, b.version_number), 0);
  const latestBoqs = rawBoqs.filter((b) => b.version_number === maxVer);

  const projectLabel = projRes.data
    ? `${projRes.data.project_code} — ${projRes.data.name}`
    : contract.project_id;

  return (
    <SubcontractDetailClient
      contract={contract}
      lines={(linesRes.data ?? []) as SubcontractorContractLineRow[]}
      advances={(advRes.data ?? []) as SubcontractorAdvanceRow[]}
      retentionReleases={(relRes.data ?? []) as SubcontractorRetentionReleaseRow[]}
      variations={(vosRes.data ?? []) as SubcontractVariationRow[]}
      ipcs={(ipcsRes.data ?? []) as SubcontractorIpcRow[]}
      comparisons={(compRes.data ?? []) as SubcontractorVsClientComparisonRow[]}
      boqOptions={latestBoqs}
      subcontractors={
        subsRes.error
          ? []
          : ((subsRes.data ?? []) as Array<{
              id: string;
              name_ar: string;
              name_en: string | null;
              vat_number: string | null;
            }>)
      }
      projectLabel={projectLabel}
      currentUserId={user.id}
      userRole={user.role}
      canWrite={hasPermission(user.role, "subcontract:write")}
      canApprove={hasPermission(user.role, "subcontract:approve")}
      canFinance={hasPermission(user.role, "subcontract:finance")}
      canApproveOpening={hasPermission(user.role, "subcontract:opening_approve")}
      apgGuarantees={
        apgRes.error
          ? []
          : ((apgRes.data ?? []) as Pick<
              GuaranteeInsuranceRow,
              | "record_type"
              | "direction"
              | "category"
              | "subcontract_id"
              | "status"
              | "expiry_date"
              | "amount_sar"
            >[])
      }
      apgLoadError={Boolean(apgRes.error)}
      todayIso={getRiyadhTodayISO()}
    />
  );
}
