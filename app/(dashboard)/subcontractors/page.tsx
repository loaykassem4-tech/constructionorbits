import { SubcontractorsLedgerClient } from "@/components/SubcontractorsLedgerClient";
import { requirePermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import {
  normalizeLedgerRow,
  type SubcontractorContractLedgerRow,
  type SubcontractorRow,
} from "@/lib/subcontractor-ledger";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function isSchemaMissing(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205" || err.code === "42703") {
    return true;
  }
  return /subcontractors|v_subcontractor_contract_ledger|subcontractor_id/i.test(
    err.message ?? ""
  );
}

export default async function SubcontractorsPage() {
  const user = await requirePermission("subcontractors:ledger", {
    nextPath: "/subcontractors",
  });

  const supabase = await createSupabaseServerClient();

  const [subsRes, ledgerRes, contractsRes, projectsRes] = await Promise.all([
    supabase
      .from("subcontractors")
      .select("*")
      .order("is_active", { ascending: false })
      .order("name_ar", { ascending: true }),
    supabase
      .from("v_subcontractor_contract_ledger")
      .select("*")
      .order("contract_no", { ascending: true }),
    supabase
      .from("subcontractor_contracts")
      .select(
        "id, project_id, contract_no, subcontractor_name, subcontractor_id, status, contract_value_sar"
      )
      .order("created_at", { ascending: false }),
    supabase
      .from("projects")
      .select("id, project_code, name")
      .order("project_code", { ascending: true }),
  ]);

  const schemaMissing =
    isSchemaMissing(subsRes.error) || isSchemaMissing(ledgerRes.error);

  const subcontractors = schemaMissing
    ? ([] as SubcontractorRow[])
    : ((subsRes.data ?? []) as SubcontractorRow[]);

  const ledgerRows: SubcontractorContractLedgerRow[] = schemaMissing
    ? []
    : ((ledgerRes.data ?? []) as Array<Record<string, unknown>>).map(
        normalizeLedgerRow
      );

  const contracts = (contractsRes.data ?? []) as Array<{
    id: string;
    project_id: string;
    contract_no: string;
    subcontractor_name: string;
    subcontractor_id: string | null;
    status: string;
    contract_value_sar: number;
  }>;

  const projects = (projectsRes.data ?? []) as Array<{
    id: string;
    project_code: string;
    name: string;
  }>;

  return (
    <SubcontractorsLedgerClient
      subcontractors={subcontractors}
      ledgerRows={ledgerRows}
      contracts={contracts}
      projects={projects}
      canManage={hasPermission(user.role, "subcontractors:manage")}
      schemaMissing={schemaMissing}
    />
  );
}
