import {
  GuaranteesClient,
  type GuaranteeProjectOption,
  type GuaranteeSubcontractOption,
} from "@/components/GuaranteesClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayISO } from "@/lib/format";
import {
  canRoleManageCompanyInsurance,
  canRoleManageProjectGuarantee,
  type GuaranteeInsuranceRow,
} from "@/lib/guarantees";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function GuaranteesPage() {
  const user = await requirePermission("guarantee:read", {
    nextPath: "/guarantees",
  });

  const supabase = await createSupabaseServerClient();
  const [rowsRes, projectsRes, subcontractsRes] = await Promise.all([
    supabase
      .from("project_guarantees_insurances")
      .select("*")
      .order("expiry_date", { ascending: true }),
    supabase
      .from("projects")
      .select("id, project_code, name")
      .order("project_code", { ascending: true }),
    supabase
      .from("subcontractor_contracts")
      .select("id, project_id, contract_no, subcontractor_name")
      .order("contract_no", { ascending: true }),
  ]);

  const loadError = rowsRes.error
    ? rowsRes.error.message || "Failed to load guarantees."
    : undefined;

  return (
    <GuaranteesClient
      rows={rowsRes.error ? [] : ((rowsRes.data ?? []) as GuaranteeInsuranceRow[])}
      loadError={loadError}
      projects={(projectsRes.data ?? []) as GuaranteeProjectOption[]}
      subcontracts={(subcontractsRes.data ?? []) as GuaranteeSubcontractOption[]}
      canManageProject={canRoleManageProjectGuarantee(user.role)}
      canManageCompany={canRoleManageCompanyInsurance(user.role)}
      todayIso={getRiyadhTodayISO()}
    />
  );
}
