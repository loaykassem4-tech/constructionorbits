import { SubcontractorsLedgerClient } from "@/components/SubcontractorsLedgerClient";
import { requirePermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import {
  normalizeLedgerRow,
  type SubcontractorContractLedgerRow,
  type SubcontractorRow,
} from "@/lib/subcontractor-ledger";
import {
  normalizePriceHistoryRow,
  normalizeScorecardRow,
  type SubcontractorEvaluationRow,
  type SubcontractorPriceHistoryRow,
  type SubcontractorQuoteRow,
  type SubcontractorScorecardRow,
} from "@/lib/subcontracts";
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

function isPhase1bSchemaMissing(
  err: { code?: string; message?: string } | null
): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205" || err.code === "42703") {
    return true;
  }
  return /v_subcontractor_scorecard|v_subcontractor_price_history|subcontractor_evaluations|subcontractor_quotes/i.test(
    err.message ?? ""
  );
}

export default async function SubcontractorsPage() {
  const user = await requirePermission("subcontractors:ledger", {
    nextPath: "/subcontractors",
  });

  const supabase = await createSupabaseServerClient();
  const canViewPricing =
    hasPermission(user.role, "subcontract:read") &&
    user.role !== "site_engineer";

  const [
    subsRes,
    ledgerRes,
    contractsRes,
    projectsRes,
    scorecardRes,
    evaluationsRes,
    priceHistoryRes,
    quotesRes,
  ] = await Promise.all([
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
    supabase
      .from("v_subcontractor_scorecard")
      .select("*")
      .order("name_ar", { ascending: true }),
    supabase
      .from("subcontractor_evaluations")
      .select("*")
      .order("created_at", { ascending: false }),
    canViewPricing
      ? supabase
          .from("v_subcontractor_price_history")
          .select("*")
          .order("price_date", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    canViewPricing
      ? supabase
          .from("subcontractor_quotes")
          .select("*")
          .neq("status", "archived")
          .order("quote_date", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);

  const schemaMissing =
    isSchemaMissing(subsRes.error) || isSchemaMissing(ledgerRes.error);

  const phase1bSchemaMissing =
    isPhase1bSchemaMissing(scorecardRes.error) ||
    isPhase1bSchemaMissing(evaluationsRes.error) ||
    isPhase1bSchemaMissing(priceHistoryRes.error) ||
    isPhase1bSchemaMissing(quotesRes.error);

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

  const scorecardRows: SubcontractorScorecardRow[] = phase1bSchemaMissing
    ? []
    : ((scorecardRes.data ?? []) as Array<Record<string, unknown>>).map(
        normalizeScorecardRow
      );

  const evaluations: SubcontractorEvaluationRow[] = phase1bSchemaMissing
    ? []
    : ((evaluationsRes.data ?? []) as SubcontractorEvaluationRow[]);

  const priceHistory: SubcontractorPriceHistoryRow[] =
    phase1bSchemaMissing || !canViewPricing
      ? []
      : ((priceHistoryRes.data ?? []) as Array<Record<string, unknown>>).map(
          normalizePriceHistoryRow
        );

  const quotes: SubcontractorQuoteRow[] =
    phase1bSchemaMissing || !canViewPricing
      ? []
      : ((quotesRes.data ?? []) as SubcontractorQuoteRow[]);

  return (
    <SubcontractorsLedgerClient
      subcontractors={subcontractors}
      ledgerRows={ledgerRows}
      contracts={contracts}
      projects={projects}
      scorecardRows={scorecardRows}
      evaluations={evaluations}
      priceHistory={priceHistory}
      quotes={quotes}
      canManage={hasPermission(user.role, "subcontractors:manage")}
      canWriteEval={
        hasPermission(user.role, "subcontract:write") ||
        hasPermission(user.role, "subcontractors:manage")
      }
      canApproveEval={hasPermission(user.role, "subcontract:approve")}
      canViewPricing={canViewPricing}
      schemaMissing={schemaMissing}
      phase1bSchemaMissing={phase1bSchemaMissing}
    />
  );
}
