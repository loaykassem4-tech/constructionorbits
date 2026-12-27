import type { UserRole } from "./permissions";

export type SiteDailyLogStatus =
  | "draft"
  | "submitted"
  | "pending_approval"
  | "approved"
  | "rejected";

export type SourceChannel = "whatsapp" | "webhook" | "web" | "manual";

export interface Project {
  id: string;
  client_id: string;
  project_code: string;
  name: string;
  location: string | null;
  baseline_start_date: string | null;
  baseline_end_date: string | null;
  status: string | null;
  is_sandbox: boolean | null;
  created_at: string | null;
}

export interface ProjectOption {
  id: string;
  project_code: string;
  name: string;
}

export interface SiteDailyLog {
  id: string;
  project_id: string | null;
  boq_item_id: string | null;
  log_date: string;
  executed_qty: number | null;
  consultant_approved_qty: number | null;
  billed_qty: number | null;
  labor_count: number | null;
  notes: string | null;
  evidence_urls: unknown;
  source_channel: string | null;
  status: string | null;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  rejection_reason: string | null;
  submitted_at: string | null;
  submitted_by: string | null;
  created_at: string | null;
}

export interface SiteDailyLogWithProject extends SiteDailyLog {
  project_name: string | null;
  project_code: string | null;
}

export interface QuoteAuditReport {
  id: string;
  quote_id: string | null;
  confirmed_math_errors: unknown;
  conflicts_for_review: unknown;
  improvement_notes: unknown;
  reviewed_by: string | null;
  review_status: string | null;
  created_at: string | null;
  quote_number_ref: string | null;
}

/**
 * Full executive overview metrics (includes quote audit counts).
 * Never queried or serialized for site_engineer.
 */
export interface ExecutiveOverviewMetrics {
  kind: "full";
  totalQuoteAudits: number;
  pendingReviewLogs: number;
  approvedLogs: number;
  laborLast7Days: number;
  dateRange: {
    startDate: string;
    endDate: string;
  };
}

/**
 * Site-only overview metrics for site_engineer.
 * Contains strictly non-financial site log metrics.
 */
export interface SiteOverviewMetrics {
  kind: "site_only";
  ownDraftLogs: number;
  submittedLogs: number;
  approvedLogs: number;
  laborLast7Days: number;
  dateRange: {
    startDate: string;
    endDate: string;
  };
}

export interface DailyLogsCounts {
  all: number;
  draft: number;
  submitted: number;
  approved: number;
  rejected: number;
}

export type MepSpecialty =
  | "electrical"
  | "mechanical"
  | "hvac"
  | "low_current"
  | "data"
  | "generators"
  | "other";

export type BoqDiscipline =
  | "electrical"
  | "mechanical"
  | "plumbing"
  | "fire_fighting"
  | "low_current"
  | "civil"
  | "finishing"
  | "general";

export type BoqMeasurementType = "quantity" | "lump_sum";

export type BoqImportMode = "initial" | "new_version";

export interface BoqImportItemPayload {
  item_code: string;
  title: string;
  description: string;
  unit: string;
  contract_qty: number;
  contract_unit_price: number;
  discipline: BoqDiscipline;
  specialty: MepSpecialty;
  measurement_type: BoqMeasurementType;
  is_zero_qty: boolean;
  section_code: string | null;
  approved_manufacturers: string | null;
}

export interface BoqProjectImportContext {
  project: ProjectSummaryBase;
  currentVersion: number;
  currentItemCount: number;
  referenceCounts: {
    activities: number;
    dailyLogs: number;
    actualCosts: number;
  };
  newVersionBlocked: boolean;
}

export interface BoqImportRpcResult {
  import_id: string;
  project_id: string;
  mode: BoqImportMode;
  version_number: number;
  inserted_count: number;
  zero_qty_count: number;
  excluded_count: number;
  total_contract_value: number;
}

export interface BoqItemOption {
  id: string;
  project_id: string;
  item_code: string;
  title: string;
  unit: string | null;
}

export interface ProjectSummaryBase {
  id: string;
  project_code: string;
  name: string;
  location: string | null;
  baseline_start_date: string | null;
  baseline_end_date: string | null;
  status: string | null;
}

export interface ProjectEvmMetrics {
  total_contract_value: number | null;
  total_budget_bac: number | null;
  total_pv: number | null;
  total_ev: number | null;
  total_ac: number | null;
  cost_variance_cv: number | null;
  schedule_variance_sv: number | null;
  cpi: number | null;
  spi: number | null;
  eac: number | null;
}

export interface ProjectEvmSummaryRow extends ProjectEvmMetrics {
  project_id: string;
}

export interface ProjectEvmItem extends ProjectSummaryBase, ProjectEvmMetrics {}

export interface BoqItemControl {
  boq_item_id: string;
  item_code: string;
  specialty: MepSpecialty | string | null;
  title: string;
  unit: string | null;
  contract_qty: number | null;
  contract_total: number | null;
  bac: number | null;
  planned_value_pv: number | null;
  total_executed_qty: number | null;
  total_consultant_approved_qty: number | null;
  total_billed_qty: number | null;
  progress_pct: number | null;
  earned_value_ev: number | null;
  actual_cost_ac: number | null;
}

export interface ManagedUserRow {
  id: string;
  email: string | null;
  full_name: string;
  role: UserRole | null;
  raw_role: string | null;
  phone: string | null;
  is_active: boolean;
  has_profile: boolean;
  created_at: string | null;
  last_sign_in_at: string | null;
}
