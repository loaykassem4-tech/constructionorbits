import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedUserProfile } from "./auth";
import { getRiyadhLast7DaysRange, isValidUuid } from "./format";
import { hasPermission } from "./permissions";
import { SupabaseConfigError } from "./supabase/errors";
import { createSupabaseServerClient } from "./supabase/server";
import type {
  BoqItemControl,
  BoqItemOption,
  BoqProjectImportContext,
  DailyLogsCounts,
  ExecutiveOverviewMetrics,
  ProjectEvmItem,
  ProjectEvmMetrics,
  ProjectEvmSummaryRow,
  ProjectOption,
  ProjectSummaryBase,
  QuoteAuditReport,
  SiteDailyLog,
  SiteDailyLogStatus,
  SiteDailyLogWithProject,
  SiteOverviewMetrics,
} from "./types";

const SITE_DAILY_LOG_BASE_COLUMNS =
  "id, project_id, boq_item_id, log_date, executed_qty, consultant_approved_qty, billed_qty, labor_count, notes, evidence_urls, source_channel, status, created_by, approved_by, approved_at, created_at";

const SITE_DAILY_LOG_EXTENDED_COLUMNS = `${SITE_DAILY_LOG_BASE_COLUMNS}, rejection_reason, submitted_at, submitted_by`;

const QUOTE_AUDIT_COLUMNS =
  "id, quote_id, confirmed_math_errors, conflicts_for_review, improvement_notes, reviewed_by, review_status, created_at, quote_number_ref";

const PROJECT_SUMMARY_COLUMNS =
  "id, project_code, name, location, baseline_start_date, baseline_end_date, status";

const PROJECT_EVM_SUMMARY_COLUMNS =
  "project_id, total_contract_value, total_budget_bac, total_pv, total_ev, total_ac, cost_variance_cv, schedule_variance_sv, cpi, spi, eac";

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

export async function getProjectsEvmList(
  caller: AuthenticatedUserProfile
): Promise<{
  projects: ProjectEvmItem[];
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

    const projects = ((projectsRes.data ?? []) as ProjectSummaryBase[]).map(
      (project) => mergeProjectWithEvm(project, summaryMap.get(project.id))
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
  project: ProjectEvmItem | null;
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
    return { project: null, boqItems: [], notFound: true };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const [projectRes, summaryRes] = await Promise.all([
      supabase
        .from("projects")
        .select(PROJECT_SUMMARY_COLUMNS)
        .eq("id", projectId)
        .maybeSingle(),
      supabase
        .from("v_project_evm_summary")
        .select(PROJECT_EVM_SUMMARY_COLUMNS)
        .eq("project_id", projectId)
        .maybeSingle(),
    ]);

    if (projectRes.error || summaryRes.error) {
      throw new Error("Database query failed");
    }

    if (!projectRes.data) {
      return { project: null, boqItems: [], notFound: true };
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

    const summary = summaryRes.data
      ? normalizeEvmSummaryRow(summaryRes.data as Record<string, unknown>)
      : undefined;

    const project = mergeProjectWithEvm(
      projectRes.data as ProjectSummaryBase,
      summary
    );

    return {
      project,
      boqItems,
      notFound: false,
    };
  } catch (error) {
    return {
      project: null,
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
