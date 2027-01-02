import { SubcontractsClient } from "@/components/SubcontractsClient";
import { requirePermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import type {
  SubcontractorAdvanceRow,
  SubcontractorContractRow,
  SubcontractorIpcRow,
  SubcontractorRetentionReleaseRow,
} from "@/lib/subcontracts";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function SubcontractsPage() {
  const user = await requirePermission("subcontract:read", {
    nextPath: "/subcontracts",
  });
  const supabase = await createSupabaseServerClient();

  const [contractsRes, projectsRes, boqRes, ipcsRes, advRes, relRes, subsRes] =
    await Promise.all([
      supabase
        .from("subcontractor_contracts")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200),
      supabase
        .from("projects")
        .select("id, project_code, name, status")
        .order("project_code", { ascending: true }),
      supabase
        .from("boq_items")
        .select("id, project_id, line_uid, item_code, title, unit, version_number")
        .order("item_code", { ascending: true }),
      supabase
        .from("subcontractor_ipcs")
        .select("contract_id, status, current_gross_sar, retention_deduction_sar, advance_recovery_sar")
        .in("status", ["approved", "paid"]),
      supabase
        .from("subcontractor_advances")
        .select("contract_id, amount_ex_vat_sar"),
      supabase
        .from("subcontractor_retention_releases")
        .select("contract_id, amount_sar"),
      supabase
        .from("subcontractors")
        .select("id, name_ar, name_en, vat_number")
        .eq("is_active", true)
        .order("name_ar", { ascending: true }),
    ]);

  const rawBoqs = (boqRes.data ?? []) as Array<{
    id: string;
    project_id: string;
    line_uid: string;
    item_code: string;
    title: string;
    unit: string | null;
    version_number: number;
  }>;
  const maxVer = new Map<string, number>();
  for (const b of rawBoqs) {
    const cur = maxVer.get(b.project_id) ?? 0;
    if (b.version_number > cur) maxVer.set(b.project_id, b.version_number);
  }
  const latestBoqs = rawBoqs.filter(
    (b) => b.version_number === maxVer.get(b.project_id)
  );

  const contracts = (contractsRes.data ?? []) as SubcontractorContractRow[];
  const approvedIpcs = (ipcsRes.data ?? []) as Pick<
    SubcontractorIpcRow,
    | "contract_id"
    | "status"
    | "current_gross_sar"
    | "retention_deduction_sar"
    | "advance_recovery_sar"
  >[];
  const advances = (advRes.data ?? []) as Pick<
    SubcontractorAdvanceRow,
    "contract_id" | "amount_ex_vat_sar"
  >[];
  const releases = (relRes.data ?? []) as Pick<
    SubcontractorRetentionReleaseRow,
    "contract_id" | "amount_sar"
  >[];

  const approvedContractStatuses = new Set(["active", "completed", "terminated"]);
  const totalContractValue = contracts
    .filter((c) => approvedContractStatuses.has(c.status))
    .reduce((s, c) => s + Number(c.contract_value_sar || 0), 0);
  const totalCertified = approvedIpcs.reduce(
    (s, i) => s + Number(i.current_gross_sar || 0),
    0
  );
  const totalRetentionHeld =
    contracts.reduce((s, c) => s + Number(c.opening_retention_held_sar || 0), 0) +
    approvedIpcs.reduce((s, i) => s + Number(i.retention_deduction_sar || 0), 0) -
    releases.reduce((s, r) => s + Number(r.amount_sar || 0), 0);
  const totalAdvanceBalance =
    contracts.reduce(
      (s, c) =>
        s +
        Number(c.opening_advance_paid_sar || 0) -
        Number(c.opening_advance_recovered_sar || 0),
      0
    ) +
    advances.reduce((s, a) => s + Number(a.amount_ex_vat_sar || 0), 0) -
    approvedIpcs.reduce((s, i) => s + Number(i.advance_recovery_sar || 0), 0);

  return (
    <SubcontractsClient
      contracts={contracts}
      projects={
        (projectsRes.data ?? []) as Array<{
          id: string;
          project_code: string;
          name: string;
          status: string;
        }>
      }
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
      kpis={{
        totalContractValue,
        totalCertified,
        totalRetentionHeld,
        totalAdvanceBalance,
      }}
      canWrite={hasPermission(user.role, "subcontract:write")}
    />
  );
}
