import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedUserProfile } from "./auth";
import { getRiyadhLast7DaysRange, getRiyadhTodayISO, isValidUuid } from "./format";
import { addCalendarDays } from "./saudi-calendar";
import { buildExpiredGuaranteesHref } from "./guarantees";
import { hasPermission } from "./permissions";
import { SupabaseConfigError } from "./supabase/errors";
import { createSupabaseServerClient } from "./supabase/server";
import { computeProjectRollup } from "./subprojects";
import type {
  ActualCostRow,
  BoqCostBreakdownWithMaterials,
  BoqCostMaterial,
  BoqItemControl,
  BoqItemOption,
  BoqMarginRiskAlert,
  BoqProjectImportContext,
  ChangeOrderRow,
  ClientOption,
  CostCategory,
  DailyLogsCounts,
  ExecutiveOverviewMetrics,
  IpcCertificate,
  IpcCertificateStatus,
  IpcCertificateType,
  IpcCertificateWithLines,
  IpcLineItem,
  MaterialPriceCatalogItem,
  ParentProjectOption,
  ProcurementItem,
  ProcurementRiskAlert,
  ProcurementRiskStatus,
  ProductivityRateOption,
  ProjectActivity,
  ProjectEvmItem,
  ProjectEvmMetrics,
  ProjectEvmRollupItem,
  ProjectEvmSummaryRow,
  ProjectFinancials,
  ProjectOption,
  ProjectSummaryBase,
  QuoteAuditReport,
  SiteDailyLog,
  SiteDailyLogStatus,
  SiteDailyLogWithProject,
  SiteOverviewMetrics,
  UnallocatedPermanentCostRow,
  PayrollSheetRow,
  WorkerRow,
  CustodyHolderBalanceRow,
  CustodyLedgerRow,
} from "./types";

const SITE_DAILY_LOG_BASE_COLUMNS =
  "id, project_id, boq_item_id, log_date, executed_qty, consultant_approved_qty, billed_qty, labor_count, notes, evidence_urls, source_channel, status, created_by, approved_by, approved_at, created_at";

const SITE_DAILY_LOG_EXTENDED_COLUMNS = `${SITE_DAILY_LOG_BASE_COLUMNS}, rejection_reason, submitted_at, submitted_by`;

const QUOTE_AUDIT_COLUMNS =
  "id, quote_id, confirmed_math_errors, conflicts_for_review, improvement_notes, reviewed_by, review_status, created_at, quote_number_ref";

const PROJECT_SUMMARY_COLUMNS =
  "id, project_code, name, location, baseline_start_date, baseline_end_date, status";

const PROJECT_SUMMARY_WITH_PARENT_COLUMNS = `${PROJECT_SUMMARY_COLUMNS}, parent_project_id`;

const PROJECT_EVM_SUMMARY_COLUMNS =
  "project_id, total_contract_value, total_budget_bac, total_pv, total_ev, total_ac, cost_variance_cv, schedule_variance_sv, cpi, spi, eac";

const PROJECT_EVM_ROLLUP_COLUMNS =
  "project_id, parent_project_id, is_subproject, subprojects_count, own_contract_value, own_budget_bac, own_pv, own_ev, own_ac, children_contract_value, children_budget_bac, children_pv, children_ev, children_ac, total_contract_value, total_budget_bac, total_pv, total_ev, total_ac, cost_variance_cv, schedule_variance_sv, cpi, spi, eac";

const BOQ_ITEM_CONTROL_COLUMNS =
  "boq_item_id, item_code, specialty, title, unit, contract_qty, contract_total, bac, planned_value_pv, total_executed_qty, total_consultant_approved_qty, total_billed_qty, progress_pct, earned_value_ev, actual_cost_ac";

const BOQ_FETCH_CHUNK_SIZE = 1000;

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeSiteDailyLogRow(raw: Record<string, unknown>): SiteDailyLog {
  return {
    id: String(raw.id ?? ""),
    project_id: typeof raw.project_id === "string" ? raw.project_id : null,
    boq_item_id: typeof raw.boq_item_id === "string" ? raw.boq_item_id : null,
    log_date: String(raw.log_date ?? ""),
    executed_qty: toNullableNumber(raw.executed_qty),
    consultant_approved_qty: toNullableNumber(raw.consultant_approved_qty),
    billed_qty: toNullableNumber(raw.billed_qty),
    labor_count: toNullableNumber(raw.labor_count),
    notes: typeof raw.notes === "string" ? raw.notes : null,
    evidence_urls: raw.evidence_urls ?? null,
    source_channel:
      typeof raw.source_channel === "string" ? raw.source_channel : null,
    status: typeof raw.status === "string" ? raw.status : null,
    created_by: typeof raw.created_by === "string" ? raw.created_by : null,
    approved_by: typeof raw.approved_by === "string" ? raw.approved_by : null,
    approved_at: typeof raw.approved_at === "string" ? raw.approved_at : null,
    rejection_reason:
      typeof raw.rejection_reason === "string" ? raw.rejection_reason : null,
    submitted_at:
      typeof raw.submitted_at === "string" ? raw.submitted_at : null,
    submitted_by:
      typeof raw.submitted_by === "string" ? raw.submitted_by : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : null,
  };
}

function normalizeEvmSummaryRow(
  raw: Record<string, unknown>
): ProjectEvmSummaryRow {
  return {
    project_id: String(raw.project_id ?? ""),
    total_contract_value: toNullableNumber(raw.total_contract_value),
    total_budget_bac: toNullableNumber(raw.total_budget_bac),
    total_pv: toNullableNumber(raw.total_pv),
    total_ev: toNullableNumber(raw.total_ev),
    total_ac: toNullableNumber(raw.total_ac),
    cost_variance_cv: toNullableNumber(raw.cost_variance_cv),
    schedule_variance_sv: toNullableNumber(raw.schedule_variance_sv),
    cpi: toNullableNumber(raw.cpi),
    spi: toNullableNumber(raw.spi),
    eac: toNullableNumber(raw.eac),
  };
}

const EMPTY_EVM_METRICS: ProjectEvmMetrics = {
  total_contract_value: null,
  total_budget_bac: null,
  total_pv: null,
  total_ev: null,
  total_ac: null,
  cost_variance_cv: null,
  schedule_variance_sv: null,
  cpi: null,
  spi: null,
  eac: null,
};

function mergeProjectWithEvm(
  project: ProjectSummaryBase,
  summary?: ProjectEvmSummaryRow
): ProjectEvmItem {
  if (!summary) {
    return {
      ...project,
      ...EMPTY_EVM_METRICS,
    };
  }
  return {
    ...project,
    total_contract_value: summary.total_contract_value,
    total_budget_bac: summary.total_budget_bac,
    total_pv: summary.total_pv,
    total_ev: summary.total_ev,
    total_ac: summary.total_ac,
    cost_variance_cv: summary.cost_variance_cv,
    schedule_variance_sv: summary.schedule_variance_sv,
    cpi: summary.cpi,
    spi: summary.spi,
    eac: summary.eac,
  };
}

function normalizeBoqControlRow(raw: Record<string, unknown>): BoqItemControl {
  return {
    boq_item_id: String(raw.boq_item_id ?? ""),
    item_code: String(raw.item_code ?? ""),
    specialty: typeof raw.specialty === "string" ? raw.specialty : null,
    title: String(raw.title ?? ""),
    unit: typeof raw.unit === "string" ? raw.unit : null,
    contract_qty: toNullableNumber(raw.contract_qty),
    contract_total: toNullableNumber(raw.contract_total),
    bac: toNullableNumber(raw.bac),
    planned_value_pv: toNullableNumber(raw.planned_value_pv),
    total_executed_qty: toNullableNumber(raw.total_executed_qty),
    total_consultant_approved_qty: toNullableNumber(
      raw.total_consultant_approved_qty
    ),
    total_billed_qty: toNullableNumber(raw.total_billed_qty),
    progress_pct: toNullableNumber(raw.progress_pct),
    earned_value_ev: toNullableNumber(raw.earned_value_ev),
    actual_cost_ac: toNullableNumber(raw.actual_cost_ac),
  };
}

interface ProjectLookup {
  name: string;
  project_code: string;
}

/**
 * Fetches strictly non-financial project identifiers (id, project_code, name)
 * via the safe get_daily_log_projects RPC under the caller's session.
 */
export async function getDailyLogProjectOptions(
  caller: AuthenticatedUserProfile
): Promise<{
  projects: ProjectOption[];
  error?: string;
}> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("get_daily_log_projects");

    if (!error && Array.isArray(data)) {
      const projects = (data as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ""),
        project_code: String(row.project_code ?? ""),
        name: String(row.name ?? ""),
      }));
      return { projects };
    }

    // Fallback only if caller has direct projects:read permission (never site_engineer)
    if (hasPermission(caller.role, "projects:read")) {
      const fallbackRes = await supabase
        .from("projects")
        .select("id, project_code, name")
        .order("project_code", { ascending: true });
      if (!fallbackRes.error && fallbackRes.data) {
        return {
          projects: fallbackRes.data as ProjectOption[],
        };
      }
    }

    return { projects: [] };
  } catch (error) {
    return {
      projects: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

async function fetchProjectsMapForCaller(
  supabase: SupabaseClient,
  caller: AuthenticatedUserProfile
): Promise<Map<string, ProjectLookup>> {
  const map = new Map<string, ProjectLookup>();

  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "get_daily_log_projects"
  );

  if (!rpcError && Array.isArray(rpcData)) {
    for (const row of rpcData as Array<Record<string, unknown>>) {
      const id = String(row.id ?? "");
      if (id) {
        map.set(id, {
          name: String(row.name ?? ""),
          project_code: String(row.project_code ?? ""),
        });
      }
    }
    return map;
  }

  if (hasPermission(caller.role, "projects:read")) {
    const { data, error } = await supabase
      .from("projects")
      .select("id, name, project_code");

    if (!error && data) {
      for (const row of data as Array<{
        id: string;
        name: string;
        project_code: string;
      }>) {
        map.set(row.id, { name: row.name, project_code: row.project_code });
      }
    }
  }

  return map;
}

function attachProjectInfo(
  logs: SiteDailyLog[],
  projectsMap: Map<string, ProjectLookup>
): SiteDailyLogWithProject[] {
  return logs.map((log) => {
    const project = log.project_id
      ? projectsMap.get(log.project_id)
      : undefined;
    return {
      ...log,
      project_name: project ? project.name : null,
      project_code: project ? project.project_code : null,
    };
  });
}

export function getSafeArabicErrorMessage(error: unknown): string {
  if (error instanceof SupabaseConfigError) {
    return error.message;
  }
  return "تعذر تحميل البيانات من الخادم حالياً. يرجى المحاولة مرة أخرى لاحقاً.";
}

async function selectLatestLogsWithFallback(
  supabase: SupabaseClient,
  limit: number
): Promise<{ rows: SiteDailyLog[]; error: boolean }> {
  const extendedRes = await supabase
    .from("site_daily_logs")
    .select(SITE_DAILY_LOG_EXTENDED_COLUMNS)
    .order("log_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);

  if (!extendedRes.error) {
    const rows = (
      (extendedRes.data ?? []) as Array<Record<string, unknown>>
    ).map(normalizeSiteDailyLogRow);
    return { rows, error: false };
  }

  const baseRes = await supabase
    .from("site_daily_logs")
    .select(SITE_DAILY_LOG_BASE_COLUMNS)
    .order("log_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);

  if (baseRes.error) {
    return { rows: [], error: true };
  }

  const rows = ((baseRes.data ?? []) as Array<Record<string, unknown>>).map(
    normalizeSiteDailyLogRow
  );
  return { rows, error: false };
}

async function countSubmittedLogsSafe(
  supabase: SupabaseClient
): Promise<number> {
  const res = await supabase
    .from("site_daily_logs")
    .select("id", { count: "exact", head: true })
    .eq("status", "submitted");
  if (res.error) {
    return 0;
  }
  return res.count ?? 0;
}

/**
 * Dedicated site-metrics-only overview query for site_engineer.
 * NEVER touches quote_audit_reports, boq_items, actual_costs, or EVM views.
 */
export async function getSiteEngineerOverviewData(
  caller: AuthenticatedUserProfile
): Promise<{
  metrics: SiteOverviewMetrics;
  latestLogs: SiteDailyLogWithProject[];
  error?: string;
}> {
  const dateRange = getRiyadhLast7DaysRange();

  try {
    const supabase = await createSupabaseServerClient();

    const [
      ownDraftRes,
      submittedCount,
      approvedCountRes,
      labor7dRes,
      latestLogsRes,
      projectsMap,
    ] = await Promise.all([
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("created_by", caller.id)
        .eq("status", "draft"),
      countSubmittedLogsSafe(supabase),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "approved"),
      supabase
        .from("site_daily_logs")
        .select("labor_count")
        .eq("status", "approved")
        .gte("log_date", dateRange.startDate)
        .lte("log_date", dateRange.endDate),
      selectLatestLogsWithFallback(supabase, 5),
      fetchProjectsMapForCaller(supabase, caller),
    ]);

    if (
      ownDraftRes.error ||
      approvedCountRes.error ||
      labor7dRes.error ||
      latestLogsRes.error
    ) {
      throw new Error("Database query failed");
    }

    const laborLast7Days = (
      (labor7dRes.data ?? []) as Array<{ labor_count: number | null }>
    ).reduce((sum, row) => {
      if (
        typeof row.labor_count === "number" &&
        Number.isFinite(row.labor_count)
      ) {
        return sum + row.labor_count;
      }
      return sum;
    }, 0);

    return {
      metrics: {
        kind: "site_only",
        ownDraftLogs: ownDraftRes.count ?? 0,
        submittedLogs: submittedCount,
        approvedLogs: approvedCountRes.count ?? 0,
        laborLast7Days,
        dateRange,
      },
      latestLogs: attachProjectInfo(latestLogsRes.rows, projectsMap),
    };
  } catch (error) {
    return {
      metrics: {
        kind: "site_only",
        ownDraftLogs: 0,
        submittedLogs: 0,
        approvedLogs: 0,
        laborLast7Days: 0,
        dateRange,
      },
      latestLogs: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

/**
 * Full executive overview query for roles with overview:full permission
 * (admin, pm, tech_office, finance, procurement).
 */
export async function getExecutiveOverviewData(
  caller: AuthenticatedUserProfile
): Promise<{
  metrics: ExecutiveOverviewMetrics;
  latestLogs: SiteDailyLogWithProject[];
  error?: string;
}> {
  const dateRange = getRiyadhLast7DaysRange();

  if (!hasPermission(caller.role, "overview:full")) {
    throw new Error("Forbidden: caller lacks overview:full permission");
  }

  try {
    const supabase = await createSupabaseServerClient();

    const [
      quoteCountRes,
      submittedCount,
      unownedDraftRes,
      approvedCountRes,
      labor7dRes,
      latestLogsRes,
      projectsMap,
    ] = await Promise.all([
      supabase
        .from("quote_audit_reports")
        .select("id", { count: "exact", head: true }),
      countSubmittedLogsSafe(supabase),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "draft")
        .is("created_by", null),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "approved"),
      supabase
        .from("site_daily_logs")
        .select("labor_count")
        .eq("status", "approved")
        .gte("log_date", dateRange.startDate)
        .lte("log_date", dateRange.endDate),
      selectLatestLogsWithFallback(supabase, 5),
      fetchProjectsMapForCaller(supabase, caller),
    ]);

    if (
      quoteCountRes.error ||
      unownedDraftRes.error ||
      approvedCountRes.error ||
      labor7dRes.error ||
      latestLogsRes.error
    ) {
      throw new Error("Database query failed");
    }

    const laborLast7Days = (
      (labor7dRes.data ?? []) as Array<{ labor_count: number | null }>
    ).reduce((sum, row) => {
      if (
        typeof row.labor_count === "number" &&
        Number.isFinite(row.labor_count)
      ) {
        return sum + row.labor_count;
      }
      return sum;
    }, 0);

    return {
      metrics: {
        kind: "full",
        totalQuoteAudits: quoteCountRes.count ?? 0,
        pendingReviewLogs: submittedCount + (unownedDraftRes.count ?? 0),
        approvedLogs: approvedCountRes.count ?? 0,
        laborLast7Days,
        dateRange,
      },
      latestLogs: attachProjectInfo(latestLogsRes.rows, projectsMap),
    };
  } catch (error) {
    return {
      metrics: {
        kind: "full",
        totalQuoteAudits: 0,
        pendingReviewLogs: 0,
        approvedLogs: 0,
        laborLast7Days: 0,
        dateRange,
      },
      latestLogs: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getDailyLogsPage(
  caller: AuthenticatedUserProfile,
  options: {
    status?: SiteDailyLogStatus | "all";
    page: number;
    pageSize?: number;
  }
): Promise<{
  logs: SiteDailyLogWithProject[];
  totalCount: number;
  counts: DailyLogsCounts;
  page: number;
  pageSize: number;
  error?: string;
}> {
  const pageSize = options.pageSize ?? 20;
  const page = Math.max(1, Math.floor(options.page || 1));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  try {
    const supabase = await createSupabaseServerClient();

    const buildLogsQuery = (columns: string) => {
      let query = supabase
        .from("site_daily_logs")
        .select(columns, { count: "exact" })
        .order("created_at", { ascending: false })
        .range(from, to);

      if (
        options.status === "draft" ||
        options.status === "submitted" ||
        options.status === "approved" ||
        options.status === "rejected"
      ) {
        query = query.eq("status", options.status);
      }
      return query;
    };

    const [
      initialLogsRes,
      allCountRes,
      draftCountRes,
      submittedCount,
      approvedCountRes,
      rejectedCountRes,
      projectsMap,
    ] = await Promise.all([
      buildLogsQuery(SITE_DAILY_LOG_EXTENDED_COLUMNS),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "draft"),
      countSubmittedLogsSafe(supabase),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "approved"),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "rejected"),
      fetchProjectsMapForCaller(supabase, caller),
    ]);

    let logsRes = initialLogsRes;
    if (logsRes.error) {
      if (options.status === "submitted") {
        // If 'submitted' enum migration hasn't been run yet, return empty submitted list gracefully
        return {
          logs: [],
          totalCount: 0,
          counts: {
            all: allCountRes.count ?? 0,
            draft: draftCountRes.count ?? 0,
            submitted: 0,
            approved: approvedCountRes.count ?? 0,
            rejected: rejectedCountRes.count ?? 0,
          },
          page,
          pageSize,
        };
      }
      logsRes = await buildLogsQuery(SITE_DAILY_LOG_BASE_COLUMNS);
    }

    if (
      logsRes.error ||
      allCountRes.error ||
      draftCountRes.error ||
      approvedCountRes.error ||
      rejectedCountRes.error
    ) {
      throw new Error("Database query failed");
    }

    const normalizedRows = (
      (logsRes.data ?? []) as unknown as Array<Record<string, unknown>>
    ).map(normalizeSiteDailyLogRow);

    const logs = attachProjectInfo(normalizedRows, projectsMap);

    return {
      logs,
      totalCount: logsRes.count ?? 0,
      counts: {
        all: allCountRes.count ?? 0,
        draft: draftCountRes.count ?? 0,
        submitted: submittedCount,
        approved: approvedCountRes.count ?? 0,
        rejected: rejectedCountRes.count ?? 0,
      },
      page,
      pageSize,
    };
  } catch (error) {
    return {
      logs: [],
      totalCount: 0,
      counts: { all: 0, draft: 0, submitted: 0, approved: 0, rejected: 0 },
      page,
      pageSize,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getQuoteAuditReportsPage(
  caller: AuthenticatedUserProfile,
  options: {
    page: number;
    pageSize?: number;
  }
): Promise<{
  reports: QuoteAuditReport[];
  totalCount: number;
  page: number;
  pageSize: number;
  error?: string;
}> {
  if (!hasPermission(caller.role, "quotes:read")) {
    throw new Error("Forbidden: caller lacks quotes:read permission");
  }

  const pageSize = options.pageSize ?? 20;
  const page = Math.max(1, Math.floor(options.page || 1));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  try {
    const supabase = await createSupabaseServerClient();

    const { data, count, error } = await supabase
      .from("quote_audit_reports")
      .select(QUOTE_AUDIT_COLUMNS, { count: "exact" })
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      throw new Error("Database query failed");
    }

    return {
      reports: (data ?? []) as QuoteAuditReport[],
      totalCount: count ?? 0,
      page,
      pageSize,
    };
  } catch (error) {
    return {
      reports: [],
      totalCount: 0,
      page,
      pageSize,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

/**
 * Fetches strictly non-financial BOQ item options (id, project_id, item_code, title, unit)
 * via the safe get_daily_log_boq_options RPC. Never exposes unit prices or budgets.
 */
export async function getBoqItemsForDailyLogs(
  caller: AuthenticatedUserProfile
): Promise<{
  items: BoqItemOption[];
  error?: string;
}> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      "get_daily_log_boq_options"
    );

    if (!rpcError && Array.isArray(rpcData)) {
      const items = (rpcData as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ""),
        project_id: String(row.project_id ?? ""),
        item_code: String(row.item_code ?? ""),
        title: String(row.title ?? ""),
        unit: typeof row.unit === "string" ? row.unit : null,
      }));
      return { items };
    }

    // Fallback direct table select ONLY for roles with financial:read permission (never site_engineer)
    if (!hasPermission(caller.role, "financial:read")) {
      return { items: [] };
    }

    const allItems: BoqItemOption[] = [];
    let from = 0;

    while (true) {
      const to = from + BOQ_FETCH_CHUNK_SIZE - 1;
      const { data, error } = await supabase
        .from("boq_items")
        .select("id, project_id, item_code, title, unit")
        .order("item_code", { ascending: true })
        .range(from, to);

      if (error) {
        throw new Error("Database query failed");
      }

      const chunk = (data ?? []) as BoqItemOption[];
      allItems.push(...chunk);

      if (chunk.length < BOQ_FETCH_CHUNK_SIZE) {
        break;
      }
      from += BOQ_FETCH_CHUNK_SIZE;
    }

    return { items: allItems };
  } catch (error) {
    return {
      items: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

function normalizeProjectSummaryBase(
  raw: Record<string, unknown>
): ProjectSummaryBase {
  return {
    id: String(raw.id ?? ""),
    project_code: String(raw.project_code ?? ""),
    name: String(raw.name ?? ""),
    location: typeof raw.location === "string" ? raw.location : null,
    baseline_start_date:
      typeof raw.baseline_start_date === "string"
        ? raw.baseline_start_date
        : null,
    baseline_end_date:
      typeof raw.baseline_end_date === "string" ? raw.baseline_end_date : null,
    status: typeof raw.status === "string" ? raw.status : null,
    parent_project_id:
      typeof raw.parent_project_id === "string" ? raw.parent_project_id : null,
  };
}

function mergeProjectWithRollup(
  project: ProjectSummaryBase,
  rollupRaw: Record<string, unknown>
): ProjectEvmRollupItem {
  return {
    ...project,
    is_subproject: Boolean(rollupRaw.is_subproject),
    subprojects_count: toNullableNumber(rollupRaw.subprojects_count) ?? 0,
    own_contract_value: toNullableNumber(rollupRaw.own_contract_value),
    own_budget_bac: toNullableNumber(rollupRaw.own_budget_bac),
    own_pv: toNullableNumber(rollupRaw.own_pv),
    own_ev: toNullableNumber(rollupRaw.own_ev),
    own_ac: toNullableNumber(rollupRaw.own_ac),
    children_contract_value: toNullableNumber(
      rollupRaw.children_contract_value
    ),
    children_budget_bac: toNullableNumber(rollupRaw.children_budget_bac),
    children_pv: toNullableNumber(rollupRaw.children_pv),
    children_ev: toNullableNumber(rollupRaw.children_ev),
    children_ac: toNullableNumber(rollupRaw.children_ac),
    total_contract_value: toNullableNumber(rollupRaw.total_contract_value),
    total_budget_bac: toNullableNumber(rollupRaw.total_budget_bac),
    total_pv: toNullableNumber(rollupRaw.total_pv),
    total_ev: toNullableNumber(rollupRaw.total_ev),
    total_ac: toNullableNumber(rollupRaw.total_ac),
    cost_variance_cv: toNullableNumber(rollupRaw.cost_variance_cv),
    schedule_variance_sv: toNullableNumber(rollupRaw.schedule_variance_sv),
    cpi: toNullableNumber(rollupRaw.cpi),
    spi: toNullableNumber(rollupRaw.spi),
    eac: toNullableNumber(rollupRaw.eac),
  };
}

export async function getProjectsEvmList(
  caller: AuthenticatedUserProfile
): Promise<{
  projects: ProjectEvmRollupItem[];
  error?: string;
}> {
  if (
    !hasPermission(caller.role, "projects:read") ||
    !hasPermission(caller.role, "financial:read")
  ) {
    throw new Error("Forbidden: caller lacks projects/financial permission");
  }

  try {
    const supabase = await createSupabaseServerClient();

    // Try migration 000007 schema first (parent_project_id + v_project_evm_rollup)
    const [projectsWithParentRes, rollupRes] = await Promise.all([
      supabase
        .from("projects")
        .select(PROJECT_SUMMARY_WITH_PARENT_COLUMNS)
        .order("project_code", { ascending: true }),
      supabase
        .from("v_project_evm_rollup")
        .select(PROJECT_EVM_ROLLUP_COLUMNS),
    ]);

    if (!projectsWithParentRes.error && !rollupRes.error) {
      const rollupMap = new Map<string, Record<string, unknown>>();
      for (const raw of (rollupRes.data ?? []) as Array<
        Record<string, unknown>
      >) {
        const pid = String(raw.project_id ?? "");
        if (pid) rollupMap.set(pid, raw);
      }

      const baseProjects = (
        (projectsWithParentRes.data ?? []) as Array<Record<string, unknown>>
      ).map(normalizeProjectSummaryBase);

      const projects: ProjectEvmRollupItem[] = baseProjects.map((proj) => {
        const r = rollupMap.get(proj.id);
        if (r) {
          return mergeProjectWithRollup(proj, r);
        }
        return computeProjectRollup(mergeProjectWithEvm(proj), []);
      });

      return { projects };
    }

    // Graceful fallback if migration 000007 has not been applied yet
    const [projectsRes, evmRes] = await Promise.all([
      supabase
        .from("projects")
        .select(PROJECT_SUMMARY_COLUMNS)
        .order("project_code", { ascending: true }),
      supabase
        .from("v_project_evm_summary")
        .select(PROJECT_EVM_SUMMARY_COLUMNS),
    ]);

    if (projectsRes.error || evmRes.error) {
      throw new Error("Database query failed");
    }

    const summaryMap = new Map<string, ProjectEvmSummaryRow>();
    for (const raw of (evmRes.data ?? []) as Array<Record<string, unknown>>) {
      const normalized = normalizeEvmSummaryRow(raw);
      if (normalized.project_id) {
        summaryMap.set(normalized.project_id, normalized);
      }
    }

    const flatItems: ProjectEvmItem[] = (
      (projectsRes.data ?? []) as Array<Record<string, unknown>>
    ).map((raw) => {
      const base = normalizeProjectSummaryBase(raw);
      return mergeProjectWithEvm(base, summaryMap.get(base.id));
    });

    const projects: ProjectEvmRollupItem[] = flatItems.map((item) =>
      computeProjectRollup(
        item,
        flatItems.filter((c) => c.parent_project_id === item.id)
      )
    );

    return { projects };
  } catch (error) {
    return {
      projects: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getProjectControlDetail(
  caller: AuthenticatedUserProfile,
  projectId: string
): Promise<{
  project: ProjectEvmRollupItem | null;
  parentProject: ParentProjectOption | null;
  subprojects: ProjectEvmRollupItem[];
  boqItems: BoqItemControl[];
  notFound: boolean;
  error?: string;
}> {
  if (
    !hasPermission(caller.role, "projects:read") ||
    !hasPermission(caller.role, "financial:read")
  ) {
    throw new Error("Forbidden: caller lacks projects/financial permission");
  }

  if (!isValidUuid(projectId)) {
    return {
      project: null,
      parentProject: null,
      subprojects: [],
      boqItems: [],
      notFound: true,
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    // Try migration 000007 schema first; fall back seamlessly if not yet applied
    let projectBase: ProjectSummaryBase | null = null;
    let hasHierarchyColumn = true;

    const projectWithParentRes = await supabase
      .from("projects")
      .select(PROJECT_SUMMARY_WITH_PARENT_COLUMNS)
      .eq("id", projectId)
      .maybeSingle();

    if (!projectWithParentRes.error) {
      if (!projectWithParentRes.data) {
        return {
          project: null,
          parentProject: null,
          subprojects: [],
          boqItems: [],
          notFound: true,
        };
      }
      projectBase = normalizeProjectSummaryBase(
        projectWithParentRes.data as Record<string, unknown>
      );
    } else {
      hasHierarchyColumn = false;
      const fallbackProjectRes = await supabase
        .from("projects")
        .select(PROJECT_SUMMARY_COLUMNS)
        .eq("id", projectId)
        .maybeSingle();

      if (fallbackProjectRes.error) {
        throw new Error("Database query failed");
      }
      if (!fallbackProjectRes.data) {
        return {
          project: null,
          parentProject: null,
          subprojects: [],
          boqItems: [],
          notFound: true,
        };
      }
      projectBase = normalizeProjectSummaryBase(
        fallbackProjectRes.data as Record<string, unknown>
      );
    }

    const [rollupRes, summaryRes, parentRes, childrenRes] = await Promise.all([
      hasHierarchyColumn
        ? supabase
            .from("v_project_evm_rollup")
            .select(PROJECT_EVM_ROLLUP_COLUMNS)
            .eq("project_id", projectId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: { message: "skipped" } }),
      supabase
        .from("v_project_evm_summary")
        .select(PROJECT_EVM_SUMMARY_COLUMNS)
        .eq("project_id", projectId)
        .maybeSingle(),
      hasHierarchyColumn && projectBase.parent_project_id
        ? supabase
            .from("projects")
            .select("id, project_code, name")
            .eq("id", projectBase.parent_project_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      hasHierarchyColumn && !projectBase.parent_project_id
        ? supabase
            .from("projects")
            .select(PROJECT_SUMMARY_WITH_PARENT_COLUMNS)
            .eq("parent_project_id", projectId)
            .order("project_code", { ascending: true })
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (summaryRes.error) {
      throw new Error("Database query failed");
    }

    const parentProject: ParentProjectOption | null =
      !parentRes.error && parentRes.data
        ? {
            id: String((parentRes.data as Record<string, unknown>).id ?? ""),
            project_code: String(
              (parentRes.data as Record<string, unknown>).project_code ?? ""
            ),
            name: String(
              (parentRes.data as Record<string, unknown>).name ?? ""
            ),
          }
        : null;

    let subprojects: ProjectEvmRollupItem[] = [];
    const childBases = (
      !childrenRes.error && Array.isArray(childrenRes.data)
        ? (childrenRes.data as Array<Record<string, unknown>>)
        : []
    ).map(normalizeProjectSummaryBase);

    if (childBases.length > 0) {
      const childIds = childBases.map((c) => c.id);
      const childEvmRes = await supabase
        .from("v_project_evm_summary")
        .select(PROJECT_EVM_SUMMARY_COLUMNS)
        .in("project_id", childIds);

      const childSummaryMap = new Map<string, ProjectEvmSummaryRow>();
      if (!childEvmRes.error && childEvmRes.data) {
        for (const raw of childEvmRes.data as Array<Record<string, unknown>>) {
          const norm = normalizeEvmSummaryRow(raw);
          if (norm.project_id) childSummaryMap.set(norm.project_id, norm);
        }
      }

      subprojects = childBases.map((cb) =>
        computeProjectRollup(
          mergeProjectWithEvm(cb, childSummaryMap.get(cb.id)),
          []
        )
      );
    }

    const boqItems: BoqItemControl[] = [];
    let from = 0;

    while (true) {
      const to = from + BOQ_FETCH_CHUNK_SIZE - 1;
      const { data, error } = await supabase
        .from("v_boq_item_control")
        .select(BOQ_ITEM_CONTROL_COLUMNS)
        .eq("project_id", projectId)
        .order("item_code", { ascending: true })
        .range(from, to);

      if (error) {
        throw new Error("Database query failed");
      }

      const chunk = ((data ?? []) as Array<Record<string, unknown>>).map(
        normalizeBoqControlRow
      );
      boqItems.push(...chunk);

      if (chunk.length < BOQ_FETCH_CHUNK_SIZE) {
        break;
      }
      from += BOQ_FETCH_CHUNK_SIZE;
    }

    const ownSummary = summaryRes.data
      ? normalizeEvmSummaryRow(summaryRes.data as Record<string, unknown>)
      : undefined;

    const project: ProjectEvmRollupItem =
      !rollupRes.error && rollupRes.data
        ? mergeProjectWithRollup(
            projectBase,
            rollupRes.data as Record<string, unknown>
          )
        : computeProjectRollup(
            mergeProjectWithEvm(projectBase, ownSummary),
            subprojects
          );

    return {
      project,
      parentProject,
      subprojects,
      boqItems,
      notFound: false,
    };
  } catch (error) {
    return {
      project: null,
      parentProject: null,
      subprojects: [],
      boqItems: [],
      notFound: false,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

/**
 * Loads project metadata, current BOQ version summary, and downstream reference counts
 * (project_activities, site_daily_logs, actual_costs) for the Smart BOQ Importer page.
 * Note: Database RPC import_project_boq_items enforces these checks authoritatively under lock.
 */
export async function getProjectBoqImportContext(
  caller: AuthenticatedUserProfile,
  projectId: string
): Promise<{
  context: BoqProjectImportContext | null;
  notFound: boolean;
  error?: string;
}> {
  if (!hasPermission(caller.role, "boq:import")) {
    throw new Error("Forbidden: caller lacks boq:import permission");
  }

  if (!isValidUuid(projectId)) {
    return { context: null, notFound: true };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data: projectRow, error: projectErr } = await supabase
      .from("projects")
      .select(PROJECT_SUMMARY_COLUMNS)
      .eq("id", projectId)
      .maybeSingle();

    if (projectErr) {
      throw new Error("Database query failed");
    }

    if (!projectRow) {
      return { context: null, notFound: true };
    }

    const { data: boqRows, error: boqErr } = await supabase
      .from("boq_items")
      .select("id, version_number")
      .eq("project_id", projectId);

    if (boqErr) {
      throw new Error("Database query failed");
    }

    const allBoqRows = (boqRows ?? []) as Array<{
      id: string;
      version_number: number;
    }>;

    let currentVersion = 0;
    for (const row of allBoqRows) {
      if (typeof row.version_number === "number" && row.version_number > currentVersion) {
        currentVersion = row.version_number;
      }
    }

    const currentItemCount =
      currentVersion > 0
        ? allBoqRows.filter((r) => r.version_number === currentVersion).length
        : 0;

    let activities = 0;
    let dailyLogs = 0;
    let actualCosts = 0;

    if (allBoqRows.length > 0) {
      const boqIds = allBoqRows.map((r) => r.id);
      const [actRes, logRes, costRes] = await Promise.all([
        supabase
          .from("project_activities")
          .select("id", { count: "exact", head: true })
          .in("boq_item_id", boqIds),
        supabase
          .from("site_daily_logs")
          .select("id", { count: "exact", head: true })
          .in("boq_item_id", boqIds),
        supabase
          .from("actual_costs")
          .select("id", { count: "exact", head: true })
          .in("boq_item_id", boqIds),
      ]);

      if (actRes.error || logRes.error || costRes.error) {
        throw new Error("Database query failed");
      }

      activities = actRes.count ?? 0;
      dailyLogs = logRes.count ?? 0;
      actualCosts = costRes.count ?? 0;
    }

    return {
      context: {
        project: projectRow as ProjectSummaryBase,
        currentVersion,
        currentItemCount,
        referenceCounts: {
          activities,
          dailyLogs,
          actualCosts,
        },
        newVersionBlocked: activities > 0 || dailyLogs > 0 || actualCosts > 0,
      },
      notFound: false,
    };
  } catch (error) {
    return {
      context: null,
      notFound: false,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

// ============================================================================
// Core Backend Engines (G1–G4) Read Helpers
// ============================================================================

export async function getBoqMarginRiskAlerts(
  caller: AuthenticatedUserProfile,
  projectId: string
): Promise<{
  alerts: BoqMarginRiskAlert[];
  error?: string;
}> {
  if (!hasPermission(caller.role, "costing:read")) {
    throw new Error("Forbidden: caller lacks costing:read permission");
  }

  if (!isValidUuid(projectId)) {
    return { alerts: [], error: "معرف المشروع غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("v_boq_margin_and_risk_alerts")
      .select(
        "boq_item_id, project_id, line_uid, item_code, title, unit, contract_qty, contract_unit_price, contract_total, budget_unit_cost, bac, total_executed_qty, earned_value_ev, actual_cost_ac, is_unbudgeted, is_loss_item, projected_margin_sar, projected_margin_pct, is_qty_overrun, is_cost_overrun, is_price_drift"
      )
      .eq("project_id", projectId)
      .order("item_code", { ascending: true });

    if (error) {
      throw new Error("Database query failed");
    }

    const alerts = ((data ?? []) as Array<Record<string, unknown>>).map(
      (row) => ({
        boq_item_id: String(row.boq_item_id ?? ""),
        project_id: String(row.project_id ?? ""),
        line_uid: String(row.line_uid ?? ""),
        item_code: String(row.item_code ?? ""),
        title: String(row.title ?? ""),
        unit: typeof row.unit === "string" ? row.unit : null,
        contract_qty: toNullableNumber(row.contract_qty),
        contract_unit_price: toNullableNumber(row.contract_unit_price) ?? 0,
        contract_total: toNullableNumber(row.contract_total),
        budget_unit_cost: toNullableNumber(row.budget_unit_cost) ?? 0,
        bac: toNullableNumber(row.bac),
        total_executed_qty: toNullableNumber(row.total_executed_qty) ?? 0,
        earned_value_ev: toNullableNumber(row.earned_value_ev) ?? 0,
        actual_cost_ac: toNullableNumber(row.actual_cost_ac) ?? 0,
        is_unbudgeted: Boolean(row.is_unbudgeted),
        is_loss_item: Boolean(row.is_loss_item),
        projected_margin_sar: toNullableNumber(row.projected_margin_sar),
        projected_margin_pct: toNullableNumber(row.projected_margin_pct),
        is_qty_overrun: Boolean(row.is_qty_overrun),
        is_cost_overrun: Boolean(row.is_cost_overrun),
        is_price_drift: Boolean(row.is_price_drift),
      })
    );

    return { alerts };
  } catch (error) {
    return {
      alerts: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getProcurementRiskAlerts(
  caller: AuthenticatedUserProfile,
  projectId?: string
): Promise<{
  alerts: ProcurementRiskAlert[];
  error?: string;
}> {
  if (!hasPermission(caller.role, "projects:read")) {
    throw new Error("Forbidden: caller lacks projects:read permission");
  }

  if (projectId !== undefined && !isValidUuid(projectId)) {
    return { alerts: [], error: "معرف المشروع غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    let query = supabase
      .from("v_procurement_risk_alerts")
      .select(
        "procurement_item_id, project_id, activity_id, item_name, discipline, status, po_number, po_date, lead_time_days, required_on_site_date, expected_delivery, at_risk_delay_days, risk_status, is_po_overdue"
      )
      .order("required_on_site_date", { ascending: true });

    if (projectId) {
      query = query.eq("project_id", projectId);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error("Database query failed");
    }

    const alerts = ((data ?? []) as Array<Record<string, unknown>>).map(
      (row) => ({
        procurement_item_id: String(row.procurement_item_id ?? ""),
        project_id: String(row.project_id ?? ""),
        activity_id:
          typeof row.activity_id === "string" ? row.activity_id : null,
        item_name: String(row.item_name ?? ""),
        discipline: String(row.discipline ?? ""),
        status: String(row.status ?? ""),
        po_number: typeof row.po_number === "string" ? row.po_number : null,
        po_date: typeof row.po_date === "string" ? row.po_date : null,
        lead_time_days: toNullableNumber(row.lead_time_days),
        required_on_site_date:
          typeof row.required_on_site_date === "string"
            ? row.required_on_site_date
            : null,
        expected_delivery:
          typeof row.expected_delivery === "string"
            ? row.expected_delivery
            : null,
        at_risk_delay_days: toNullableNumber(row.at_risk_delay_days),
        risk_status: String(
          row.risk_status ?? "incomplete_data"
        ) as ProcurementRiskStatus,
        is_po_overdue:
          typeof row.is_po_overdue === "boolean" ? row.is_po_overdue : null,
      })
    );

    return { alerts };
  } catch (error) {
    return {
      alerts: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getMaterialPriceCatalog(
  caller: AuthenticatedUserProfile,
  options?: { activeOnly?: boolean }
): Promise<{
  items: MaterialPriceCatalogItem[];
  error?: string;
}> {
  if (!hasPermission(caller.role, "projects:read")) {
    throw new Error("Forbidden: caller lacks projects:read permission");
  }

  try {
    const supabase = await createSupabaseServerClient();
    let query = supabase
      .from("material_price_catalog")
      .select(
        "id, item_code, name_ar, name_en, discipline, unit, unit_price, supplier_name, effective_date, is_active, updated_by, updated_at"
      )
      .order("item_code", { ascending: true })
      .order("effective_date", { ascending: false });

    if (options?.activeOnly) {
      query = query.eq("is_active", true);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error("Database query failed");
    }

    const items = ((data ?? []) as Array<Record<string, unknown>>).map(
      (row) => ({
        id: String(row.id ?? ""),
        item_code: String(row.item_code ?? ""),
        name_ar: String(row.name_ar ?? ""),
        name_en: typeof row.name_en === "string" ? row.name_en : null,
        discipline: String(row.discipline ?? ""),
        unit: String(row.unit ?? ""),
        unit_price: toNullableNumber(row.unit_price) ?? 0,
        supplier_name:
          typeof row.supplier_name === "string" ? row.supplier_name : null,
        effective_date: String(row.effective_date ?? ""),
        is_active: Boolean(row.is_active),
        updated_by: String(row.updated_by ?? ""),
        updated_at: String(row.updated_at ?? ""),
      })
    );

    return { items };
  } catch (error) {
    return {
      items: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getIpcCertificates(
  caller: AuthenticatedUserProfile,
  projectId: string
): Promise<{
  certificates: IpcCertificateWithLines[];
  error?: string;
}> {
  if (!hasPermission(caller.role, "costing:read")) {
    throw new Error("Forbidden: caller lacks costing:read permission");
  }

  if (!isValidUuid(projectId)) {
    return { certificates: [], error: "معرف المشروع غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data: certRows, error: certErr } = await supabase
      .from("ipc_certificates")
      .select(
        "id, project_id, ipc_number, certificate_type, period_from, period_to, status, retention_pct, advance_recovery_pct, price_reductions, other_withholdings, vat_pct, gross_amount, retention_amount, advance_recovery_amount, taxable_amount, vat_amount, net_payable, created_by, approved_by, approved_at, paid_by, paid_at, created_at, updated_at"
      )
      .eq("project_id", projectId)
      .order("ipc_number", { ascending: true });

    if (certErr) {
      throw new Error("Database query failed");
    }

    const certs: IpcCertificate[] = (
      (certRows ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id ?? ""),
      project_id: String(row.project_id ?? ""),
      ipc_number: toNullableNumber(row.ipc_number) ?? 0,
      certificate_type: String(
        row.certificate_type ?? "interim"
      ) as IpcCertificateType,
      period_from: String(row.period_from ?? ""),
      period_to: String(row.period_to ?? ""),
      status: String(row.status ?? "draft") as IpcCertificateStatus,
      retention_pct: toNullableNumber(row.retention_pct) ?? 0,
      advance_recovery_pct: toNullableNumber(row.advance_recovery_pct) ?? 0,
      price_reductions: toNullableNumber(row.price_reductions) ?? 0,
      other_withholdings: toNullableNumber(row.other_withholdings) ?? 0,
      vat_pct: toNullableNumber(row.vat_pct) ?? 0,
      gross_amount: toNullableNumber(row.gross_amount) ?? 0,
      retention_amount: toNullableNumber(row.retention_amount) ?? 0,
      advance_recovery_amount:
        toNullableNumber(row.advance_recovery_amount) ?? 0,
      taxable_amount: toNullableNumber(row.taxable_amount) ?? 0,
      vat_amount: toNullableNumber(row.vat_amount) ?? 0,
      net_payable: toNullableNumber(row.net_payable) ?? 0,
      created_by: String(row.created_by ?? ""),
      approved_by:
        typeof row.approved_by === "string" ? row.approved_by : null,
      approved_at:
        typeof row.approved_at === "string" ? row.approved_at : null,
      paid_by: typeof row.paid_by === "string" ? row.paid_by : null,
      paid_at: typeof row.paid_at === "string" ? row.paid_at : null,
      created_at: String(row.created_at ?? ""),
      updated_at: String(row.updated_at ?? ""),
    }));

    if (certs.length === 0) {
      return { certificates: [] };
    }

    const { data: lineRows, error: lineErr } = await supabase
      .from("ipc_line_items")
      .select(
        "id, ipc_id, boq_item_id, boq_line_uid, prev_cumulative_qty, current_qty, cumulative_qty, contract_unit_price, current_amount"
      )
      .in(
        "ipc_id",
        certs.map((c) => c.id)
      );

    if (lineErr) {
      throw new Error("Database query failed");
    }

    const linesByIpc = new Map<string, IpcLineItem[]>();
    for (const raw of (lineRows ?? []) as Array<Record<string, unknown>>) {
      const line: IpcLineItem = {
        id: String(raw.id ?? ""),
        ipc_id: String(raw.ipc_id ?? ""),
        boq_item_id: String(raw.boq_item_id ?? ""),
        boq_line_uid: String(raw.boq_line_uid ?? ""),
        prev_cumulative_qty: toNullableNumber(raw.prev_cumulative_qty) ?? 0,
        current_qty: toNullableNumber(raw.current_qty) ?? 0,
        cumulative_qty: toNullableNumber(raw.cumulative_qty) ?? 0,
        contract_unit_price: toNullableNumber(raw.contract_unit_price) ?? 0,
        current_amount: toNullableNumber(raw.current_amount) ?? 0,
      };
      const arr = linesByIpc.get(line.ipc_id) ?? [];
      arr.push(line);
      linesByIpc.set(line.ipc_id, arr);
    }

    return {
      certificates: certs.map((c) => ({
        ...c,
        lines: linesByIpc.get(c.id) ?? [],
      })),
    };
  } catch (error) {
    return {
      certificates: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getProjectFinancials(
  caller: AuthenticatedUserProfile,
  projectId: string
): Promise<{
  financials: ProjectFinancials | null;
  error?: string;
}> {
  if (!hasPermission(caller.role, "costing:read")) {
    throw new Error("Forbidden: caller lacks costing:read permission");
  }

  if (!isValidUuid(projectId)) {
    return { financials: null, error: "معرف المشروع غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("project_financials")
      .select("project_id, advance_payment_amount, updated_by, updated_at")
      .eq("project_id", projectId)
      .maybeSingle();

    if (error) {
      throw new Error("Database query failed");
    }

    if (!data) {
      return { financials: null };
    }

    const row = data as Record<string, unknown>;
    return {
      financials: {
        project_id: String(row.project_id ?? ""),
        advance_payment_amount:
          toNullableNumber(row.advance_payment_amount) ?? 0,
        updated_by: String(row.updated_by ?? ""),
        updated_at: String(row.updated_at ?? ""),
      },
    };
  } catch (error) {
    return {
      financials: null,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getClientOptions(
  caller: AuthenticatedUserProfile
): Promise<{
  clients: ClientOption[];
  error?: string;
}> {
  if (!hasPermission(caller.role, "projects:create")) {
    throw new Error("Forbidden: caller lacks projects:create permission");
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("clients")
      .select("id, name, vat_number, commercial_reg")
      .order("name", { ascending: true });

    if (error) {
      throw new Error("Database query failed");
    }

    const clients = ((data ?? []) as Array<Record<string, unknown>>).map(
      (row) => ({
        id: String(row.id ?? ""),
        name: String(row.name ?? ""),
        vat_number:
          typeof row.vat_number === "string" ? row.vat_number : null,
        commercial_reg:
          typeof row.commercial_reg === "string" ? row.commercial_reg : null,
      })
    );

    return { clients };
  } catch (error) {
    return {
      clients: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getProjectChangeOrders(
  caller: AuthenticatedUserProfile,
  projectId: string,
  options?: { page?: number; pageSize?: number }
): Promise<{
  changeOrders: ChangeOrderRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  error?: string;
}> {
  if (!hasPermission(caller.role, "projects:read")) {
    throw new Error("Forbidden: caller lacks projects:read permission");
  }

  const pageSize = Math.min(100, Math.max(1, Math.floor(options?.pageSize ?? 25)));
  const page = Math.max(1, Math.floor(options?.page ?? 1));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  if (!isValidUuid(projectId)) {
    return {
      changeOrders: [],
      totalCount: 0,
      page,
      pageSize,
      error: "معرف المشروع غير صالح.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, count, error } = await supabase
      .from("change_orders")
      .select(
        "id, project_id, co_number, description, schedule_impact_days, status, rejection_reason, created_by, approved_by, approved_at, created_at",
        { count: "exact" }
      )
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      throw new Error("Database query failed");
    }

    const changeOrders: ChangeOrderRow[] = (
      (data ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id ?? ""),
      project_id: String(row.project_id ?? ""),
      co_number: String(row.co_number ?? ""),
      description: String(row.description ?? ""),
      schedule_impact_days: toNullableNumber(row.schedule_impact_days),
      status:
        typeof row.status === "string"
          ? (row.status as SiteDailyLogStatus)
          : null,
      rejection_reason:
        typeof row.rejection_reason === "string" ? row.rejection_reason : null,
      created_by: typeof row.created_by === "string" ? row.created_by : null,
      approved_by:
        typeof row.approved_by === "string" ? row.approved_by : null,
      approved_at:
        typeof row.approved_at === "string" ? row.approved_at : null,
      created_at: typeof row.created_at === "string" ? row.created_at : null,
    }));

    return {
      changeOrders,
      totalCount: count ?? 0,
      page,
      pageSize,
    };
  } catch (error) {
    return {
      changeOrders: [],
      totalCount: 0,
      page,
      pageSize,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getProjectActualCosts(
  caller: AuthenticatedUserProfile,
  projectId: string,
  options?: { page?: number; pageSize?: number }
): Promise<{
  actualCosts: ActualCostRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  error?: string;
}> {
  // Matches tightened DB RLS (admin, pm, tech_office, finance ONLY; blocks procurement & site_engineer)
  if (!hasPermission(caller.role, "costing:read")) {
    throw new Error("Forbidden: caller lacks costing:read permission");
  }

  const pageSize = Math.min(100, Math.max(1, Math.floor(options?.pageSize ?? 25)));
  const page = Math.max(1, Math.floor(options?.page ?? 1));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  if (!isValidUuid(projectId)) {
    return {
      actualCosts: [],
      totalCount: 0,
      page,
      pageSize,
      error: "معرف المشروع غير صالح.",
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, count, error } = await supabase
      .from("actual_costs")
      .select(
        "id, project_id, boq_item_id, cost_date, category, description, amount, reference_no, is_accrued, is_installed, status, created_by, approved_by, created_at, source_supplier_invoice_id, source_subcontractor_ipc_id, is_reversal",
        { count: "exact" }
      )
      .eq("project_id", projectId)
      .order("cost_date", { ascending: false })
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      throw new Error("Database query failed");
    }

    const actualCosts: ActualCostRow[] = (
      (data ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id ?? ""),
      project_id: String(row.project_id ?? ""),
      boq_item_id: String(row.boq_item_id ?? ""),
      cost_date: String(row.cost_date ?? ""),
      category: String(row.category ?? "direct_expense") as CostCategory,
      description:
        typeof row.description === "string" ? row.description : null,
      amount: toNullableNumber(row.amount) ?? 0,
      reference_no:
        typeof row.reference_no === "string" ? row.reference_no : null,
      is_accrued: typeof row.is_accrued === "boolean" ? row.is_accrued : null,
      is_installed:
        typeof row.is_installed === "boolean" ? row.is_installed : null,
      status:
        typeof row.status === "string"
          ? (row.status as SiteDailyLogStatus)
          : null,
      created_by: typeof row.created_by === "string" ? row.created_by : null,
      approved_by:
        typeof row.approved_by === "string" ? row.approved_by : null,
      created_at: typeof row.created_at === "string" ? row.created_at : null,
      source_supplier_invoice_id:
        typeof row.source_supplier_invoice_id === "string"
          ? row.source_supplier_invoice_id
          : null,
      source_subcontractor_ipc_id:
        typeof row.source_subcontractor_ipc_id === "string"
          ? row.source_subcontractor_ipc_id
          : null,
      is_reversal: Boolean(row.is_reversal),
    }));

    return {
      actualCosts,
      totalCount: count ?? 0,
      page,
      pageSize,
    };
  } catch (error) {
    return {
      actualCosts: [],
      totalCount: 0,
      page,
      pageSize,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getProjectBoqCostBreakdowns(
  caller: AuthenticatedUserProfile,
  boqItemIds: string[]
): Promise<{
  breakdowns: Record<string, BoqCostBreakdownWithMaterials>;
  error?: string;
}> {
  if (!hasPermission(caller.role, "costing:read")) {
    throw new Error("Forbidden: caller lacks costing:read permission");
  }

  const validIds = boqItemIds.filter((id) => isValidUuid(id));
  if (validIds.length === 0) {
    return { breakdowns: {} };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const [breakdownsRes, materialsRes] = await Promise.all([
      supabase
        .from("boq_cost_breakdowns")
        .select(
          "boq_item_id, material_unit_cost, labor_unit_cost, equipment_unit_cost, subcontractor_unit_cost, waste_pct, overhead_pct, contingency_pct, productivity_rate_id, notes, updated_by, updated_at"
        )
        .in("boq_item_id", validIds),
      supabase
        .from("boq_cost_materials")
        .select(
          "id, boq_item_id, material_price_id, qty_per_unit, unit_price_snapshot"
        )
        .in("boq_item_id", validIds),
    ]);

    if (breakdownsRes.error || materialsRes.error) {
      throw new Error("Database query failed");
    }

    const materialsByBoq = new Map<string, BoqCostMaterial[]>();
    for (const raw of (materialsRes.data ?? []) as Array<
      Record<string, unknown>
    >) {
      const mat: BoqCostMaterial = {
        id: String(raw.id ?? ""),
        boq_item_id: String(raw.boq_item_id ?? ""),
        material_price_id: String(raw.material_price_id ?? ""),
        qty_per_unit: toNullableNumber(raw.qty_per_unit) ?? 0,
        unit_price_snapshot: toNullableNumber(raw.unit_price_snapshot) ?? 0,
      };
      const arr = materialsByBoq.get(mat.boq_item_id) ?? [];
      arr.push(mat);
      materialsByBoq.set(mat.boq_item_id, arr);
    }

    const map: Record<string, BoqCostBreakdownWithMaterials> = {};
    for (const raw of (breakdownsRes.data ?? []) as Array<
      Record<string, unknown>
    >) {
      const boqItemId = String(raw.boq_item_id ?? "");
      map[boqItemId] = {
        boq_item_id: boqItemId,
        material_unit_cost: toNullableNumber(raw.material_unit_cost) ?? 0,
        labor_unit_cost: toNullableNumber(raw.labor_unit_cost) ?? 0,
        equipment_unit_cost: toNullableNumber(raw.equipment_unit_cost) ?? 0,
        subcontractor_unit_cost:
          toNullableNumber(raw.subcontractor_unit_cost) ?? 0,
        waste_pct: toNullableNumber(raw.waste_pct) ?? 0,
        overhead_pct: toNullableNumber(raw.overhead_pct) ?? 0,
        contingency_pct: toNullableNumber(raw.contingency_pct) ?? 0,
        productivity_rate_id:
          typeof raw.productivity_rate_id === "string"
            ? raw.productivity_rate_id
            : null,
        notes: typeof raw.notes === "string" ? raw.notes : null,
        updated_by: String(raw.updated_by ?? ""),
        updated_at: String(raw.updated_at ?? ""),
        materials: materialsByBoq.get(boqItemId) ?? [],
      };
    }

    return { breakdowns: map };
  } catch (error) {
    return {
      breakdowns: {},
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getProjectCostingHasHistory(
  caller: AuthenticatedUserProfile,
  projectId: string
): Promise<{
  hasHistory: boolean;
  error?: string;
}> {
  if (!hasPermission(caller.role, "costing:read")) {
    throw new Error("Forbidden: caller lacks costing:read permission");
  }

  if (!isValidUuid(projectId)) {
    return { hasHistory: false };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const [costsRes, ipcsRes] = await Promise.all([
      supabase
        .from("actual_costs")
        .select("id", { count: "exact", head: true })
        .eq("project_id", projectId),
      supabase
        .from("ipc_certificates")
        .select("id", { count: "exact", head: true })
        .eq("project_id", projectId)
        .in("status", ["approved", "paid"]),
    ]);

    if (costsRes.error || ipcsRes.error) {
      throw new Error("Database query failed");
    }

    return {
      hasHistory: (costsRes.count ?? 0) > 0 || (ipcsRes.count ?? 0) > 0,
    };
  } catch (error) {
    return {
      hasHistory: false,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

// ============================================================================
// F4 Read Helpers: Project Activities, Productivity Rates & Procurement Items
// ============================================================================

export async function getProjectActivities(
  caller: AuthenticatedUserProfile,
  projectId: string
): Promise<{
  activities: ProjectActivity[];
  error?: string;
}> {
  if (!hasPermission(caller.role, "projects:read")) {
    throw new Error("Forbidden: caller lacks projects:read permission");
  }

  if (!isValidUuid(projectId)) {
    return { activities: [], error: "معرف المشروع غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("project_activities")
      .select(
        "id, project_id, boq_item_id, activity_code, wbs_code, floor_zone, activity_name, discipline, boq_weight_pct, unit, planned_qty, planned_cost, duration_days, planned_start, planned_finish, actual_progress_pct, status, productivity_rate_id, planned_man_hours, created_at, updated_at"
      )
      .eq("project_id", projectId)
      .order("activity_code", { ascending: true });

    if (error) {
      throw new Error("Database query failed");
    }

    const activities: ProjectActivity[] = (
      (data ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id ?? ""),
      project_id: String(row.project_id ?? ""),
      boq_item_id: typeof row.boq_item_id === "string" ? row.boq_item_id : null,
      activity_code: String(row.activity_code ?? ""),
      wbs_code: typeof row.wbs_code === "string" ? row.wbs_code : null,
      floor_zone: typeof row.floor_zone === "string" ? row.floor_zone : null,
      activity_name: String(row.activity_name ?? ""),
      discipline: String(row.discipline ?? "general"),
      boq_weight_pct: toNullableNumber(row.boq_weight_pct),
      unit: typeof row.unit === "string" ? row.unit : null,
      planned_qty: toNullableNumber(row.planned_qty),
      planned_cost: toNullableNumber(row.planned_cost),
      duration_days: toNullableNumber(row.duration_days),
      planned_start:
        typeof row.planned_start === "string" ? row.planned_start : null,
      planned_finish:
        typeof row.planned_finish === "string" ? row.planned_finish : null,
      actual_progress_pct: toNullableNumber(row.actual_progress_pct),
      status: String(row.status ?? "not_started"),
      productivity_rate_id:
        typeof row.productivity_rate_id === "string"
          ? row.productivity_rate_id
          : null,
      planned_man_hours: toNullableNumber(row.planned_man_hours),
      created_at: String(row.created_at ?? ""),
      updated_at: String(row.updated_at ?? ""),
    }));

    return { activities };
  } catch (error) {
    return {
      activities: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getProductivityRates(
  caller: AuthenticatedUserProfile
): Promise<{
  rates: ProductivityRateOption[];
  error?: string;
}> {
  if (!hasPermission(caller.role, "projects:read")) {
    throw new Error("Forbidden: caller lacks projects:read permission");
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("productivity_rates")
      .select("*")
      .limit(500);

    if (error) {
      throw new Error("Database query failed");
    }

    const rates: ProductivityRateOption[] = (
      (data ?? []) as Array<Record<string, unknown>>
    ).map((row) => {
      const label =
        (typeof row.activity_name === "string" && row.activity_name) ||
        (typeof row.task_name === "string" && row.task_name) ||
        (typeof row.name === "string" && row.name) ||
        (typeof row.description === "string" && row.description) ||
        (typeof row.trade === "string" && row.trade) ||
        String(row.id ?? "").slice(0, 8);
      return {
        id: String(row.id ?? ""),
        label,
        discipline:
          typeof row.discipline === "string" ? row.discipline : null,
        unit: String(row.unit ?? ""),
        daily_rate_per_worker: toNullableNumber(row.daily_rate_per_worker),
      };
    });

    return { rates };
  } catch (error) {
    return {
      rates: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getProjectProcurementItems(
  caller: AuthenticatedUserProfile,
  projectId: string
): Promise<{
  items: ProcurementItem[];
  error?: string;
}> {
  if (!hasPermission(caller.role, "projects:read")) {
    throw new Error("Forbidden: caller lacks projects:read permission");
  }

  if (!isValidUuid(projectId)) {
    return { items: [], error: "معرف المشروع غير صالح." };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("procurement_items")
      .select(
        "id, project_id, activity_id, item_name, discipline, is_long_lead, submittal_date, approval_date, po_number, po_date, supplier_name, expected_delivery_date, actual_delivery_date, status, notes, lead_time_days, required_on_site_date, created_at, updated_at"
      )
      .eq("project_id", projectId)
      .order("created_at", { ascending: false });

    if (error) {
      throw new Error("Database query failed");
    }

    const items: ProcurementItem[] = (
      (data ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id ?? ""),
      project_id: String(row.project_id ?? ""),
      activity_id: typeof row.activity_id === "string" ? row.activity_id : null,
      item_name: String(row.item_name ?? ""),
      discipline: String(row.discipline ?? "general"),
      is_long_lead: Boolean(row.is_long_lead),
      submittal_date:
        typeof row.submittal_date === "string" ? row.submittal_date : null,
      approval_date:
        typeof row.approval_date === "string" ? row.approval_date : null,
      po_number: typeof row.po_number === "string" ? row.po_number : null,
      po_date: typeof row.po_date === "string" ? row.po_date : null,
      supplier_name:
        typeof row.supplier_name === "string" ? row.supplier_name : null,
      expected_delivery_date:
        typeof row.expected_delivery_date === "string"
          ? row.expected_delivery_date
          : null,
      actual_delivery_date:
        typeof row.actual_delivery_date === "string"
          ? row.actual_delivery_date
          : null,
      status: String(row.status ?? "pending_submittal"),
      notes: typeof row.notes === "string" ? row.notes : null,
      lead_time_days: toNullableNumber(row.lead_time_days),
      required_on_site_date:
        typeof row.required_on_site_date === "string"
          ? row.required_on_site_date
          : null,
      created_at: String(row.created_at ?? ""),
      updated_at: String(row.updated_at ?? ""),
    }));

    return { items };
  } catch (error) {
    return {
      items: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

// ============================================================================
// Executive & Site Alert Radar (strictly pre-gated by RBAC before querying)
// ============================================================================

export type AlertRadarSeverity = "critical" | "warning" | "info";

export interface AlertRadarItem {
  id: string;
  category: "daily_logs" | "boq_margin" | "procurement" | "guarantees" | "submittals" | "precon";
  severity: AlertRadarSeverity;
  title: string;
  subtitle: string;
  href: string;
  isExpiredGuarantee?: boolean;
}

export interface AlertRadarSourceState {
  key: "daily_logs" | "boq_margin" | "procurement" | "guarantees" | "submittals" | "precon";
  label: string;
  count: number;
  error?: string;
}

export interface AlertRadarData {
  status: "ok" | "partial" | "error";
  totalAlerts: number;
  sources: AlertRadarSourceState[];
  items: AlertRadarItem[];
  failedSources: string[];
  expiredGuaranteesCount: number;
  expiredGuaranteesHref: string;
  includeCompanyGuarantees: boolean;
}

const SEVERITY_ORDER: Record<AlertRadarSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

/**
 * Fetches real alert radar data under the caller's RLS session.
 * Permissions are checked BEFORE any database query:
 * - Pending daily logs: all authenticated roles (within RLS scope)
 * - BOQ loss / overrun items: ONLY roles with `costing:read` (NEVER site_engineer or procurement)
 * - Long-Lead procurement risks: ONLY roles with `projects:read` (NEVER site_engineer)
 */
export async function getAlertRadarData(
  caller: AuthenticatedUserProfile,
  options?: { includeCompanyGuarantees?: boolean }
): Promise<AlertRadarData> {
  const includeCompanyGuarantees = options?.includeCompanyGuarantees ?? true;
  const expiredGuaranteesHref = buildExpiredGuaranteesHref(
    includeCompanyGuarantees
  );
  const canReadCosting = hasPermission(caller.role, "costing:read");
  const canReadProjects = hasPermission(caller.role, "projects:read");
  const canApproveLogs = hasPermission(caller.role, "daily_logs:approve");
  const canReadGuarantees =
    caller.role === "admin" ||
    caller.role === "pm" ||
    caller.role === "finance" ||
    caller.role === "procurement";
  const canReadOverdueSubmittals =
    caller.role === "admin" ||
    caller.role === "pm" ||
    caller.role === "tech_office";

  const sources: AlertRadarSourceState[] = [];
  const items: AlertRadarItem[] = [];
  const failedSources: string[] = [];
  let expiredGuaranteesCount = 0;

  try {
    const supabase = await createSupabaseServerClient();
    const projectsMap = await fetchProjectsMapForCaller(supabase, caller);

    // 1) Pending daily logs (everyone, strictly within RLS)
    const dailyLogsPromise = (async () => {
      try {
        const [submittedRes, extraDraftRes] = await Promise.all([
          supabase
            .from("site_daily_logs")
            .select("id, project_id, log_date, status", { count: "exact" })
            .eq("status", "submitted")
            .order("log_date", { ascending: false })
            .limit(4),
          canApproveLogs
            ? supabase
                .from("site_daily_logs")
                .select("id", { count: "exact", head: true })
                .eq("status", "draft")
                .is("created_by", null)
            : Promise.resolve({ count: 0, error: null }),
        ]);

        if (submittedRes.error || extraDraftRes.error) {
          throw new Error("Daily logs alert query failed");
        }

        const submittedCount = submittedRes.count ?? 0;
        const unownedDraftCount = extraDraftRes.count ?? 0;
        const totalPending = submittedCount + unownedDraftCount;

        sources.push({
          key: "daily_logs",
          label: "اليوميات المعلقة",
          count: totalPending,
        });

        const rows = (submittedRes.data ?? []) as Array<{
          id: string;
          project_id: string | null;
          log_date: string;
        }>;

        for (const row of rows.slice(0, 3)) {
          const proj = row.project_id
            ? projectsMap.get(row.project_id)
            : undefined;
          items.push({
            id: `log-${row.id}`,
            category: "daily_logs",
            severity: "warning",
            title: proj
              ? `يومية معلقة — ${proj.name}`
              : "يومية موقع بانتظار الاعتماد",
            subtitle: `تاريخ اليومية: ${row.log_date}`,
            href: "/daily-logs?status=submitted",
          });
        }

        if (unownedDraftCount > 0) {
          items.push({
            id: "logs-unowned-drafts",
            category: "daily_logs",
            severity: "info",
            title: `${unownedDraftCount} مسودة واردة بانتظار المراجعة`,
            subtitle: "يوميات مسجلة عبر التكامل وتحتاج مراجعة وتقديم",
            href: "/daily-logs?status=draft",
          });
        }
      } catch (err) {
        const msg = getSafeArabicErrorMessage(err);
        sources.push({
          key: "daily_logs",
          label: "اليوميات المعلقة",
          count: 0,
          error: msg,
        });
        failedSources.push("اليوميات المعلقة");
      }
    })();

    // 2) BOQ loss / overrun items (STRICTLY gated by costing:read BEFORE querying)
    const boqRiskPromise = canReadCosting
      ? (async () => {
          try {
            const { data, error } = await supabase
              .from("v_boq_margin_and_risk_alerts")
              .select(
                "boq_item_id, project_id, item_code, title, is_loss_item, is_cost_overrun, is_qty_overrun"
              )
              .or(
                "is_loss_item.eq.true,is_cost_overrun.eq.true,is_qty_overrun.eq.true"
              )
              .limit(100);

            if (error) {
              throw new Error("BOQ risk alerts query failed");
            }

            const rows = (data ?? []) as Array<{
              boq_item_id: string;
              project_id: string;
              item_code: string;
              title: string;
              is_loss_item: boolean;
              is_cost_overrun: boolean;
              is_qty_overrun: boolean;
            }>;

            sources.push({
              key: "boq_margin",
              label: "بنود خاسرة أو متجاوزة",
              count: rows.length,
            });

            // Sort loss items first, then cost overrun, then qty overrun
            const sorted = [...rows].sort((a, b) => {
              const score = (r: typeof a) =>
                (r.is_loss_item ? 4 : 0) +
                (r.is_cost_overrun ? 2 : 0) +
                (r.is_qty_overrun ? 1 : 0);
              return score(b) - score(a);
            });

            for (const row of sorted.slice(0, 4)) {
              const proj = projectsMap.get(row.project_id);
              const flags: string[] = [];
              if (row.is_loss_item) flags.push("بند خاسر");
              if (row.is_cost_overrun) flags.push("تجاوز تكلفة");
              if (row.is_qty_overrun) flags.push("تجاوز كمية");

              items.push({
                id: `boq-${row.boq_item_id}`,
                category: "boq_margin",
                severity:
                  row.is_loss_item || row.is_cost_overrun
                    ? "critical"
                    : "warning",
                title: `${row.item_code} — ${row.title}`,
                subtitle: `${proj ? `${proj.name} • ` : ""}${flags.join("، ")}`,
                href: `/projects/${row.project_id}`,
              });
            }
          } catch (err) {
            const msg = getSafeArabicErrorMessage(err);
            sources.push({
              key: "boq_margin",
              label: "بنود خاسرة أو متجاوزة",
              count: 0,
              error: msg,
            });
            failedSources.push("البنود الخاسرة والمتجاوزة");
          }
        })()
      : Promise.resolve();

    // 3) Long-Lead procurement risks (STRICTLY gated by projects:read BEFORE querying)
    const procurementPromise = canReadProjects
      ? (async () => {
          try {
            const res = await getProcurementRiskAlerts(caller);
            if (res.error) {
              throw new Error(res.error);
            }

            const risky = res.alerts.filter(
              (a) => a.risk_status === "at_risk" || a.is_po_overdue === true
            );

            sources.push({
              key: "procurement",
              label: "تنبيهات Long-Lead",
              count: risky.length,
            });

            const sorted = [...risky].sort((a, b) => {
              const score = (r: (typeof risky)[number]) =>
                (r.is_po_overdue ? 2 : 0) +
                (r.risk_status === "at_risk" ? 1 : 0);
              return score(b) - score(a);
            });

            for (const row of sorted.slice(0, 3)) {
              const proj = projectsMap.get(row.project_id);
              const isCritical = row.is_po_overdue === true;
              const statusLabel = isCritical
                ? "تأخر أمر الشراء"
                : "معرّض للتأخير";

              items.push({
                id: `proc-${row.procurement_item_id}`,
                category: "procurement",
                severity: isCritical ? "critical" : "warning",
                title: row.item_name,
                subtitle: `${proj ? `${proj.name} • ` : ""}${statusLabel}${
                  row.at_risk_delay_days && row.at_risk_delay_days > 0
                    ? ` (${row.at_risk_delay_days} يوم)`
                    : ""
                }`,
                href: `/projects/${row.project_id}/procurement`,
              });
            }
          } catch (err) {
            const msg = getSafeArabicErrorMessage(err);
            sources.push({
              key: "procurement",
              label: "تنبيهات Long-Lead",
              count: 0,
              error: msg,
            });
            failedSources.push("تنبيهات Long-Lead");
          }
        })()
      : Promise.resolve();

    // 4) Guarantees & Insurance expiry alerts (admin, pm, finance, procurement)
    const guaranteesPromise = canReadGuarantees
      ? (async () => {
          try {
            let listQuery = supabase
              .from("v_guarantee_alerts")
              .select(
                "id, project_id, is_company_level, record_type, category, reference_no, issuing_institution, days_remaining, effective_status, severity",
                { count: "exact" }
              )
              .order("days_remaining", { ascending: true })
              .limit(6);

            let expiredQuery = supabase
              .from("v_guarantee_alerts")
              .select("id", { count: "exact", head: true })
              .eq("effective_status", "expired");

            if (!includeCompanyGuarantees) {
              listQuery = listQuery.eq("is_company_level", false);
              expiredQuery = expiredQuery.eq("is_company_level", false);
            }

            const [listRes, expiredRes] = await Promise.all([
              listQuery,
              expiredQuery,
            ]);

            if (listRes.error || expiredRes.error) {
              throw new Error("Guarantees alert query failed");
            }

            expiredGuaranteesCount = expiredRes.count ?? 0;

            sources.push({
              key: "guarantees",
              label: "الضمانات والتأمين",
              count: listRes.count ?? 0,
            });

            const rows = (listRes.data ?? []) as Array<{
              id: string;
              project_id: string | null;
              is_company_level: boolean;
              reference_no: string;
              issuing_institution: string;
              days_remaining: number;
              effective_status: "expired" | "expiring_soon";
              severity: AlertRadarSeverity;
            }>;

            for (const row of rows) {
              const proj = row.project_id
                ? projectsMap.get(row.project_id)
                : undefined;
              const isExpired = row.effective_status === "expired";
              const scopeText = row.is_company_level
                ? "وثيقة شركة"
                : proj
                  ? proj.name
                  : "مشروع";
              items.push({
                id: `guar-${row.id}`,
                category: "guarantees",
                severity: row.severity,
                title: `${row.reference_no} — ${row.issuing_institution}`,
                subtitle: `${scopeText} • ${
                  isExpired
                    ? `منتهي منذ ${Math.abs(row.days_remaining)} يوم`
                    : `ينتهي خلال ${row.days_remaining} يوم`
                }`,
                href: `/guarantees/${row.id}`,
                isExpiredGuarantee: isExpired,
              });
            }
          } catch (err) {
            const msg = getSafeArabicErrorMessage(err);
            sources.push({
              key: "guarantees",
              label: "الضمانات والتأمين",
              count: 0,
              error: msg,
            });
            failedSources.push("الضمانات والتأمين");
          }
        })()
      : Promise.resolve();

    // 5) Overdue submitted drawings/material submittals (admin, pm, tech_office ONLY — never site_engineer)
    const submittalsPromise = canReadOverdueSubmittals
      ? (async () => {
          try {
            const todayIso = getRiyadhTodayISO();
            const subRes = await supabase
              .from("submittal_revisions")
              .select(
                "id, submittal_id, project_id, revision_code, required_response_date",
                { count: "exact" }
              )
              .eq("status", "submitted")
              .lt("required_response_date", todayIso)
              .order("required_response_date", { ascending: true })
              .limit(4);

            if (subRes.error) {
              throw new Error("Submittals alert query failed");
            }

            const rows = (subRes.data ?? []) as Array<{
              id: string;
              submittal_id: string;
              project_id: string;
              revision_code: string;
              required_response_date: string;
            }>;

            const parentMap = new Map<
              string,
              { submittal_no: string; title: string; submittal_type: string }
            >();
            if (rows.length > 0) {
              const pRes = await supabase
                .from("submittals")
                .select("id, submittal_no, title, submittal_type")
                .in(
                  "id",
                  rows.map((r) => r.submittal_id)
                );
              for (const p of (pRes.data ?? []) as Array<{
                id: string;
                submittal_no: string;
                title: string;
                submittal_type: string;
              }>) {
                parentMap.set(p.id, p);
              }
            }

            sources.push({
              key: "submittals",
              label: "الاعتمادات المتأخرة",
              count: subRes.count ?? 0,
            });

            for (const row of rows.slice(0, 3)) {
              const parent = parentMap.get(row.submittal_id);
              const proj = projectsMap.get(row.project_id);
              items.push({
                id: `sub-${row.id}`,
                category: "submittals",
                severity: "warning",
                title: parent
                  ? `${parent.submittal_no} (${row.revision_code}) — ${parent.title}`
                  : `اعتماد متأخر (${row.revision_code})`,
                subtitle: `${proj ? proj.name : "مشروع"} • كان مطلوباً ${row.required_response_date}`,
                href: `/submittals/${row.submittal_id}`,
              });
            }
          } catch (err) {
            const msg = getSafeArabicErrorMessage(err);
            sources.push({
              key: "submittals",
              label: "الاعتمادات المتأخرة",
              count: 0,
              error: msg,
            });
            failedSources.push("الاعتمادات المتأخرة");
          }
        })()
      : Promise.resolve();

    // 6) Expiring / expired approved Pre-Construction offers (admin, pm, tech_office ONLY)
    const preconPromise = canReadOverdueSubmittals
      ? (async () => {
          try {
            const todayIso = getRiyadhTodayISO();
            const thresholdIso = addCalendarDays(todayIso, 7);
            const preconRes = await supabase
              .from("precon_studies")
              .select("id, study_code, project_name, valid_until", { count: "exact" })
              .eq("status", "approved")
              .is("bid_outcome", null)
              .lte("valid_until", thresholdIso)
              .order("valid_until", { ascending: true })
              .limit(4);

            if (preconRes.error) {
              throw new Error("Precon validity alert query failed");
            }

            sources.push({
              key: "precon",
              label: "عروض ما قبل التنفيذ",
              count: preconRes.count ?? 0,
            });

            for (const row of (preconRes.data ?? []) as Array<{
              id: string;
              study_code: string;
              project_name: string;
              valid_until: string;
            }>) {
              const expired = row.valid_until < todayIso;
              items.push({
                id: `precon-${row.id}`,
                category: "precon",
                severity: expired ? "critical" : "warning",
                title: `${row.study_code} — ${row.project_name}`,
                subtitle: expired
                  ? `انتهت صلاحية العرض في ${row.valid_until}`
                  : `تنتهي صلاحية العرض في ${row.valid_until}`,
                href: `/precon/${row.id}`,
              });
            }
          } catch (err) {
            const msg = getSafeArabicErrorMessage(err);
            sources.push({
              key: "precon",
              label: "عروض ما قبل التنفيذ",
              count: 0,
              error: msg,
            });
            failedSources.push("عروض ما قبل التنفيذ");
          }
        })()
      : Promise.resolve();

    await Promise.all([
      dailyLogsPromise,
      boqRiskPromise,
      procurementPromise,
      guaranteesPromise,
      submittalsPromise,
      preconPromise,
    ]);

    items.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

    const totalAlerts = sources.reduce(
      (sum, s) => sum + (s.error ? 0 : s.count),
      0
    );

    const status: AlertRadarData["status"] =
      failedSources.length === 0
        ? "ok"
        : failedSources.length >= sources.length
          ? "error"
          : "partial";

    return {
      status,
      totalAlerts,
      sources,
      items: items.slice(0, 6),
      failedSources,
      expiredGuaranteesCount,
      expiredGuaranteesHref,
      includeCompanyGuarantees,
    };
  } catch {
    return {
      status: "error",
      totalAlerts: 0,
      sources: [],
      items: [],
      failedSources: ["رادار التنبيهات"],
      expiredGuaranteesCount: 0,
      expiredGuaranteesHref,
      includeCompanyGuarantees,
    };
  }
}

// ============================================================================
// Workforce & Loaded Payroll (Migration 000008 — admin, pm, finance ONLY)
// ============================================================================

export async function getWorkforceDashboardData(
  caller: AuthenticatedUserProfile
): Promise<{
  workers: WorkerRow[];
  sheets: PayrollSheetRow[];
  unallocatedCosts: UnallocatedPermanentCostRow[];
  projects: ProjectOption[];
  migrationPending: boolean;
  error?: string;
}> {
  if (!hasPermission(caller.role, "workforce:read")) {
    throw new Error("Forbidden: caller lacks workforce:read permission");
  }

  try {
    const supabase = await createSupabaseServerClient();
    const [workersRes, sheetsRes, unallocRes, projectsRes] = await Promise.all([
      supabase
        .from("workers")
        .select(
          "id, worker_code, full_name, specialty, phone, worker_type, is_active, default_daily_rate, base_monthly_salary, monthly_gov_fees, monthly_other_allowances, allowances_breakdown, paid_months_per_year, effective_work_months_per_year, work_days_per_month, loaded_monthly_cost, loaded_daily_rate, notes"
        )
        .order("worker_type", { ascending: true })
        .order("worker_code", { ascending: true }),
      supabase
        .from("payroll_sheets")
        .select(
          "id, sheet_number, sheet_type, project_id, period_start, period_end, status, notes, total_gross_earned, total_advances, total_net_payable, total_allocated_cost, total_unallocated_cost, total_paid_amount, payment_status, approved_at, reversed_at, reversal_reason, created_at"
        )
        .order("period_start", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase
        .from("v_permanent_unallocated_costs")
        .select(
          "sheet_id, sheet_number, period_start, period_end, worker_id, worker_code, full_name, specialty, unallocated_days, daily_rate_snapshot, unallocated_cost"
        )
        .order("period_start", { ascending: false }),
      supabase
        .from("projects")
        .select("id, project_code, name")
        .order("project_code", { ascending: true }),
    ]);

    if (workersRes.error || sheetsRes.error || unallocRes.error) {
      const code =
        workersRes.error?.code ??
        sheetsRes.error?.code ??
        unallocRes.error?.code;
      const msg =
        workersRes.error?.message ??
        sheetsRes.error?.message ??
        unallocRes.error?.message ??
        "";
      if (
        code === "42P01" ||
        code === "PGRST205" ||
        msg.toLowerCase().includes("does not exist") ||
        msg.toLowerCase().includes("schema cache")
      ) {
        return {
          workers: [],
          sheets: [],
          unallocatedCosts: [],
          projects: (projectsRes.data ?? []) as ProjectOption[],
          migrationPending: true,
        };
      }
      throw new Error("Database query failed");
    }

    const workers: WorkerRow[] = (
      (workersRes.data ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id ?? ""),
      worker_code: String(row.worker_code ?? ""),
      full_name: String(row.full_name ?? ""),
      specialty: String(row.specialty ?? ""),
      phone: typeof row.phone === "string" ? row.phone : null,
      worker_type:
        row.worker_type === "permanent" ? "permanent" : "temporary",
      is_active: Boolean(row.is_active),
      default_daily_rate: toNullableNumber(row.default_daily_rate) ?? 0,
      base_monthly_salary: toNullableNumber(row.base_monthly_salary) ?? 0,
      monthly_gov_fees: toNullableNumber(row.monthly_gov_fees) ?? 0,
      monthly_other_allowances:
        toNullableNumber(row.monthly_other_allowances) ?? 0,
      allowances_breakdown:
        row.allowances_breakdown &&
        typeof row.allowances_breakdown === "object"
          ? (row.allowances_breakdown as Record<string, number | undefined>)
          : {},
      paid_months_per_year: toNullableNumber(row.paid_months_per_year) ?? 12,
      effective_work_months_per_year:
        toNullableNumber(row.effective_work_months_per_year) ?? 11,
      work_days_per_month: toNullableNumber(row.work_days_per_month) ?? 26,
      loaded_monthly_cost: toNullableNumber(row.loaded_monthly_cost) ?? 0,
      loaded_daily_rate: toNullableNumber(row.loaded_daily_rate) ?? 0,
      notes: typeof row.notes === "string" ? row.notes : null,
    }));

    const sheets: PayrollSheetRow[] = (
      (sheetsRes.data ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id ?? ""),
      sheet_number: String(row.sheet_number ?? ""),
      sheet_type:
        row.sheet_type === "permanent_allocation"
          ? "permanent_allocation"
          : "temporary_weekly",
      project_id: typeof row.project_id === "string" ? row.project_id : null,
      period_start: String(row.period_start ?? ""),
      period_end: String(row.period_end ?? ""),
      status:
        row.status === "approved" || row.status === "reversed"
          ? row.status
          : "draft",
      notes: typeof row.notes === "string" ? row.notes : null,
      total_gross_earned: toNullableNumber(row.total_gross_earned) ?? 0,
      total_advances: toNullableNumber(row.total_advances) ?? 0,
      total_net_payable: toNullableNumber(row.total_net_payable) ?? 0,
      total_allocated_cost: toNullableNumber(row.total_allocated_cost) ?? 0,
      total_unallocated_cost:
        toNullableNumber(row.total_unallocated_cost) ?? 0,
      total_paid_amount: toNullableNumber(row.total_paid_amount) ?? 0,
      payment_status:
        row.payment_status === "paid" || row.payment_status === "partial"
          ? row.payment_status
          : "unpaid",
      approved_at:
        typeof row.approved_at === "string" ? row.approved_at : null,
      reversed_at:
        typeof row.reversed_at === "string" ? row.reversed_at : null,
      reversal_reason:
        typeof row.reversal_reason === "string" ? row.reversal_reason : null,
      created_at: String(row.created_at ?? ""),
    }));

    const unallocatedCosts: UnallocatedPermanentCostRow[] = (
      (unallocRes.data ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      sheet_id: String(row.sheet_id ?? ""),
      sheet_number: String(row.sheet_number ?? ""),
      period_start: String(row.period_start ?? ""),
      period_end: String(row.period_end ?? ""),
      worker_id: String(row.worker_id ?? ""),
      worker_code: String(row.worker_code ?? ""),
      full_name: String(row.full_name ?? ""),
      specialty: String(row.specialty ?? ""),
      unallocated_days: toNullableNumber(row.unallocated_days) ?? 0,
      daily_rate_snapshot: toNullableNumber(row.daily_rate_snapshot) ?? 0,
      unallocated_cost: toNullableNumber(row.unallocated_cost) ?? 0,
    }));

    return {
      workers,
      sheets,
      unallocatedCosts,
      projects: (projectsRes.data ?? []) as ProjectOption[],
      migrationPending: false,
    };
  } catch (error) {
    return {
      workers: [],
      sheets: [],
      unallocatedCosts: [],
      projects: [],
      migrationPending: false,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

// ============================================================================
// Custodies & Payment Source (Migration 000009 — admin, pm, finance ONLY)
// ============================================================================

export async function getCustodiesDashboardData(
  caller: AuthenticatedUserProfile
): Promise<{
  holders: CustodyHolderBalanceRow[];
  ledger: CustodyLedgerRow[];
  approvedSheets: PayrollSheetRow[];
  projects: ProjectOption[];
  migrationPending: boolean;
  error?: string;
}> {
  if (!hasPermission(caller.role, "custodies:read")) {
    throw new Error("Forbidden: caller lacks custodies:read permission");
  }

  try {
    const supabase = await createSupabaseServerClient();
    const [holdersRes, ledgerRes, sheetsRes, projectsRes] = await Promise.all([
      supabase
        .from("v_custody_holder_balances")
        .select(
          "custody_holder_id, holder_code, full_name, role_title, phone, is_active, total_issued, total_spent_and_settled, total_returned, total_reimbursed, current_balance, is_negative_balance"
        )
        .order("holder_code", { ascending: true }),
      supabase
        .from("custody_ledger")
        .select(
          "id, custody_holder_id, tx_date, tx_type, direction, amount, project_id, actual_cost_id, payroll_sheet_id, reference_no, notes, created_at"
        )
        .order("tx_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("payroll_sheets")
        .select(
          "id, sheet_number, sheet_type, project_id, period_start, period_end, status, notes, total_gross_earned, total_advances, total_net_payable, total_allocated_cost, total_unallocated_cost, total_paid_amount, payment_status, approved_at, reversed_at, reversal_reason, created_at"
        )
        .eq("status", "approved")
        .order("period_start", { ascending: false }),
      supabase
        .from("projects")
        .select("id, project_code, name")
        .order("project_code", { ascending: true }),
    ]);

    if (holdersRes.error || ledgerRes.error) {
      const code = holdersRes.error?.code ?? ledgerRes.error?.code;
      const msg = holdersRes.error?.message ?? ledgerRes.error?.message ?? "";
      if (
        code === "42P01" ||
        code === "PGRST205" ||
        msg.toLowerCase().includes("does not exist") ||
        msg.toLowerCase().includes("schema cache")
      ) {
        return {
          holders: [],
          ledger: [],
          approvedSheets: [],
          projects: (projectsRes.data ?? []) as ProjectOption[],
          migrationPending: true,
        };
      }
      throw new Error("Database query failed");
    }

    const holders: CustodyHolderBalanceRow[] = (
      (holdersRes.data ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      custody_holder_id: String(row.custody_holder_id ?? ""),
      holder_code: String(row.holder_code ?? ""),
      full_name: String(row.full_name ?? ""),
      role_title: typeof row.role_title === "string" ? row.role_title : null,
      phone: typeof row.phone === "string" ? row.phone : null,
      is_active: Boolean(row.is_active),
      total_issued: toNullableNumber(row.total_issued) ?? 0,
      total_spent_and_settled:
        toNullableNumber(row.total_spent_and_settled) ?? 0,
      total_returned: toNullableNumber(row.total_returned) ?? 0,
      total_reimbursed: toNullableNumber(row.total_reimbursed) ?? 0,
      current_balance: toNullableNumber(row.current_balance) ?? 0,
      is_negative_balance: Boolean(row.is_negative_balance),
    }));

    const ledger: CustodyLedgerRow[] = (
      (ledgerRes.data ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id ?? ""),
      custody_holder_id: String(row.custody_holder_id ?? ""),
      tx_date: String(row.tx_date ?? ""),
      tx_type: String(row.tx_type ?? "field_expense") as CustodyLedgerRow["tx_type"],
      direction: row.direction === "in" ? "in" : "out",
      amount: toNullableNumber(row.amount) ?? 0,
      project_id: typeof row.project_id === "string" ? row.project_id : null,
      actual_cost_id:
        typeof row.actual_cost_id === "string" ? row.actual_cost_id : null,
      payroll_sheet_id:
        typeof row.payroll_sheet_id === "string" ? row.payroll_sheet_id : null,
      reference_no:
        typeof row.reference_no === "string" ? row.reference_no : null,
      notes: typeof row.notes === "string" ? row.notes : null,
      created_at: String(row.created_at ?? ""),
    }));

    const approvedSheets: PayrollSheetRow[] = !sheetsRes.error
      ? ((sheetsRes.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
          id: String(row.id ?? ""),
          sheet_number: String(row.sheet_number ?? ""),
          sheet_type:
            row.sheet_type === "permanent_allocation"
              ? "permanent_allocation"
              : "temporary_weekly",
          project_id: typeof row.project_id === "string" ? row.project_id : null,
          period_start: String(row.period_start ?? ""),
          period_end: String(row.period_end ?? ""),
          status: "approved",
          notes: typeof row.notes === "string" ? row.notes : null,
          total_gross_earned: toNullableNumber(row.total_gross_earned) ?? 0,
          total_advances: toNullableNumber(row.total_advances) ?? 0,
          total_net_payable: toNullableNumber(row.total_net_payable) ?? 0,
          total_allocated_cost: toNullableNumber(row.total_allocated_cost) ?? 0,
          total_unallocated_cost:
            toNullableNumber(row.total_unallocated_cost) ?? 0,
          total_paid_amount: toNullableNumber(row.total_paid_amount) ?? 0,
          payment_status:
            row.payment_status === "paid" || row.payment_status === "partial"
              ? row.payment_status
              : "unpaid",
          approved_at:
            typeof row.approved_at === "string" ? row.approved_at : null,
          reversed_at:
            typeof row.reversed_at === "string" ? row.reversed_at : null,
          reversal_reason:
            typeof row.reversal_reason === "string"
              ? row.reversal_reason
              : null,
          created_at: String(row.created_at ?? ""),
        }))
      : [];

    return {
      holders,
      ledger,
      approvedSheets,
      projects: (projectsRes.data ?? []) as ProjectOption[],
      migrationPending: false,
    };
  } catch (error) {
    return {
      holders: [],
      ledger: [],
      approvedSheets: [],
      projects: [],
      migrationPending: false,
      error: getSafeArabicErrorMessage(error),
    };
  }
}
