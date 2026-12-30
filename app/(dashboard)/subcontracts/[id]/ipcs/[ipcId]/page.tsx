import { notFound } from "next/navigation";
import { SubcontractIpcDetailClient } from "@/components/SubcontractIpcDetailClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayISO, isValidUuid } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import type {
  SubcontractorContractLineRow,
  SubcontractorContractRow,
  SubcontractorIpcDeductionRow,
  SubcontractorIpcLineRow,
  SubcontractorIpcRow,
} from "@/lib/subcontracts";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function SubcontractIpcDetailPage({
  params,
}: {
  params: Promise<{ id: string; ipcId: string }>;
}) {
  const user = await requirePermission("subcontract:read");
  const { id, ipcId } = await params;
  if (!isValidUuid(id) || !isValidUuid(ipcId)) notFound();

  const supabase = await createSupabaseServerClient();
  const [contractRes, ipcRes, linesRes, dedRes, contractLinesRes] =
    await Promise.all([
      supabase
        .from("subcontractor_contracts")
        .select("*")
        .eq("id", id)
        .maybeSingle(),
      supabase
        .from("subcontractor_ipcs")
        .select("*")
        .eq("id", ipcId)
        .eq("contract_id", id)
        .maybeSingle(),
      supabase
        .from("subcontractor_ipc_lines")
        .select("*")
        .eq("ipc_id", ipcId)
        .order("created_at", { ascending: true }),
      supabase
        .from("subcontractor_ipc_deductions")
        .select("*")
        .eq("ipc_id", ipcId)
        .order("created_at", { ascending: true }),
      supabase
        .from("subcontractor_contract_lines")
        .select("*")
        .eq("contract_id", id),
    ]);

  if (contractRes.error || !contractRes.data || ipcRes.error || !ipcRes.data) {
    notFound();
  }

  const contract = contractRes.data as SubcontractorContractRow;
  const ipc = ipcRes.data as SubcontractorIpcRow;

  const { data: proj } = await supabase
    .from("projects")
    .select("project_code, name")
    .eq("id", contract.project_id)
    .maybeSingle();

  const projectLabel = proj
    ? `${proj.project_code} — ${proj.name}`
    : contract.project_id;

  return (
    <SubcontractIpcDetailClient
      contract={contract}
      ipc={ipc}
      ipcLines={(linesRes.data ?? []) as SubcontractorIpcLineRow[]}
      contractLines={(contractLinesRes.data ?? []) as SubcontractorContractLineRow[]}
      deductions={(dedRes.data ?? []) as SubcontractorIpcDeductionRow[]}
      projectLabel={projectLabel}
      currentUserId={user.id}
      userRole={user.role}
      canWrite={hasPermission(user.role, "subcontract:write")}
      canApprove={hasPermission(user.role, "subcontract:approve")}
      canFinance={hasPermission(user.role, "subcontract:finance")}
      todayIso={getRiyadhTodayISO()}
    />
  );
}
