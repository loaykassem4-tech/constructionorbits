import "server-only";
import { getSupabaseServerClient, SupabaseConfigError } from "./supabase";
import { getRiyadhLast7DaysRange, isValidUuid } from "./format";
import type {
  BoqItemControl,
  BoqItemOption,
  DailyLogsCounts,
  OverviewMetrics,
  ProjectEvmItem,
  ProjectEvmMetrics,
  ProjectEvmSummaryRow,
  ProjectSummaryBase,
  QuoteAuditReport,
  SiteDailyLog,
  SiteDailyLogStatus,
  SiteDailyLogWithProject,
} from "./types";

const SITE_DAILY_LOG_COLUMNS =
  "id, project_id, boq_item_id, log_date, executed_qty, consultant_approved_qty, billed_qty, labor_count, notes, evidence_urls, source_channel, status, created_by, approved_by, approved_at, created_at";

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

async function fetchProjectsMap(): Promise<Map<string, ProjectLookup>> {
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("projects")
    .select("id, name, project_code");

  const map = new Map<string, ProjectLookup>();
  if (error || !data) {
    return map;
  }

  for (const row of data as Array<{
    id: string;
    name: string;
    project_code: string;
  }>) {
    map.set(row.id, { name: row.name, project_code: row.project_code });
  }
  return map;
}

function attachProjectInfo(
  logs: SiteDailyLog[],
  projectsMap: Map<string, ProjectLookup>
): SiteDailyLogWithProject[] {
  return logs.map((log) => {
    const project = log.project_id ? projectsMap.get(log.project_id) : undefined;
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

export async function getOverviewData(): Promise<{
  metrics: OverviewMetrics;
  latestLogs: SiteDailyLogWithProject[];
  error?: string;
}> {
  const dateRange = getRiyadhLast7DaysRange();

  try {
    const supabase = getSupabaseServerClient();

    const [
      quoteCountRes,
      draftCountRes,
      approvedCountRes,
      labor7dRes,
      latestLogsRes,
      projectsMap,
    ] = await Promise.all([
      supabase
        .from("quote_audit_reports")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "draft"),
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
      supabase
        .from("site_daily_logs")
        .select(SITE_DAILY_LOG_COLUMNS)
        .order("log_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(5),
      fetchProjectsMap(),
    ]);

    if (
      quoteCountRes.error ||
      draftCountRes.error ||
      approvedCountRes.error ||
      labor7dRes.error ||
      latestLogsRes.error
    ) {
      throw new Error("Database query failed");
    }

    const laborLast7Days = (
      (labor7dRes.data ?? []) as Array<{ labor_count: number | null }>
    ).reduce((sum, row) => {
      if (typeof row.labor_count === "number" && Number.isFinite(row.labor_count)) {
        return sum + row.labor_count;
      }
      return sum;
    }, 0);

    const latestLogs = attachProjectInfo(
      (latestLogsRes.data ?? []) as SiteDailyLog[],
      projectsMap
    );

    return {
      metrics: {
        totalQuoteAudits: quoteCountRes.count ?? 0,
        pendingDraftLogs: draftCountRes.count ?? 0,
        approvedLogs: approvedCountRes.count ?? 0,
        laborLast7Days,
        dateRange,
      },
      latestLogs,
    };
  } catch (error) {
    return {
      metrics: {
        totalQuoteAudits: 0,
        pendingDraftLogs: 0,
        approvedLogs: 0,
        laborLast7Days: 0,
        dateRange,
      },
      latestLogs: [],
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getDailyLogsPage(options: {
  status?: SiteDailyLogStatus | "all";
  page: number;
  pageSize?: number;
}): Promise<{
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
    const supabase = getSupabaseServerClient();

    let logsQuery = supabase
      .from("site_daily_logs")
      .select(SITE_DAILY_LOG_COLUMNS, { count: "exact" })
      .order("created_at", { ascending: false })
      .range(from, to);

    if (
      options.status === "draft" ||
      options.status === "approved" ||
      options.status === "rejected"
    ) {
      logsQuery = logsQuery.eq("status", options.status);
    }

    const [
      logsRes,
      allCountRes,
      draftCountRes,
      approvedCountRes,
      rejectedCountRes,
      projectsMap,
    ] = await Promise.all([
      logsQuery,
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "draft"),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "approved"),
      supabase
        .from("site_daily_logs")
        .select("id", { count: "exact", head: true })
        .eq("status", "rejected"),
      fetchProjectsMap(),
    ]);

    if (
      logsRes.error ||
      allCountRes.error ||
      draftCountRes.error ||
      approvedCountRes.error ||
      rejectedCountRes.error
    ) {
      throw new Error("Database query failed");
    }

    const logs = attachProjectInfo(
      (logsRes.data ?? []) as SiteDailyLog[],
      projectsMap
    );

    return {
      logs,
      totalCount: logsRes.count ?? 0,
      counts: {
        all: allCountRes.count ?? 0,
        draft: draftCountRes.count ?? 0,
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
      counts: { all: 0, draft: 0, approved: 0, rejected: 0 },
      page,
      pageSize,
      error: getSafeArabicErrorMessage(error),
    };
  }
}

export async function getQuoteAuditReportsPage(options: {
  page: number;
  pageSize?: number;
}): Promise<{
  reports: QuoteAuditReport[];
  totalCount: number;
  page: number;
  pageSize: number;
  error?: string;
}> {
  const pageSize = options.pageSize ?? 20;
  const page = Math.max(1, Math.floor(options.page || 1));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  try {
    const supabase = getSupabaseServerClient();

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

export async function getBoqItemsForDailyLogs(): Promise<{
  items: BoqItemOption[];
  error?: string;
}> {
  try {
    const supabase = getSupabaseServerClient();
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

export async function getProjectsEvmList(): Promise<{
  projects: ProjectEvmItem[];
  error?: string;
}> {
  try {
    const supabase = getSupabaseServerClient();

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

export async function getProjectControlDetail(projectId: string): Promise<{
  project: ProjectEvmItem | null;
  boqItems: BoqItemControl[];
  notFound: boolean;
  error?: string;
}> {
  if (!isValidUuid(projectId)) {
    return { project: null, boqItems: [], notFound: true };
  }

  try {
    const supabase = getSupabaseServerClient();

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
