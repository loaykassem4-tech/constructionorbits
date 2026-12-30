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

export interface ClientOption {
  id: string;
  name: string;
  vat_number: string | null;
  commercial_reg: string | null;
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
  parent_project_id: string | null;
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

export interface ProjectEvmRollupItem extends ProjectEvmItem {
  is_subproject: boolean;
  subprojects_count: number;
  own_contract_value: number | null;
  own_budget_bac: number | null;
  own_pv: number | null;
  own_ev: number | null;
  own_ac: number | null;
  children_contract_value: number | null;
  children_budget_bac: number | null;
  children_pv: number | null;
  children_ev: number | null;
  children_ac: number | null;
}

export interface ParentProjectOption {
  id: string;
  project_code: string;
  name: string;
}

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

// ============================================================================
// Core Backend Engines (G1–G4) Types
// ============================================================================

export interface ProjectFinancials {
  project_id: string;
  advance_payment_amount: number;
  updated_by: string;
  updated_at: string;
}

export interface MaterialPriceCatalogItem {
  id: string;
  item_code: string;
  name_ar: string;
  name_en: string | null;
  discipline: string;
  unit: string;
  unit_price: number;
  supplier_name: string | null;
  effective_date: string;
  is_active: boolean;
  updated_by: string;
  updated_at: string;
}

export interface BoqCostBreakdown {
  boq_item_id: string;
  material_unit_cost: number;
  labor_unit_cost: number;
  equipment_unit_cost: number;
  subcontractor_unit_cost: number;
  waste_pct: number;
  overhead_pct: number;
  contingency_pct: number;
  productivity_rate_id: string | null;
  notes: string | null;
  updated_by: string;
  updated_at: string;
}

export interface BoqCostMaterial {
  id: string;
  boq_item_id: string;
  material_price_id: string;
  qty_per_unit: number;
  unit_price_snapshot: number;
}

export interface BoqCostBreakdownWithMaterials extends BoqCostBreakdown {
  materials: BoqCostMaterial[];
}

export interface BoqMarginRiskAlert {
  boq_item_id: string;
  project_id: string;
  line_uid: string;
  item_code: string;
  title: string;
  unit: string | null;
  contract_qty: number | null;
  contract_unit_price: number;
  contract_total: number | null;
  budget_unit_cost: number;
  bac: number | null;
  total_executed_qty: number;
  earned_value_ev: number;
  actual_cost_ac: number;
  is_unbudgeted: boolean;
  is_loss_item: boolean;
  projected_margin_sar: number | null;
  projected_margin_pct: number | null;
  is_qty_overrun: boolean;
  is_cost_overrun: boolean;
  is_price_drift: boolean;
}

export type IpcCertificateType = "interim" | "final";

export type IpcCertificateStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "rejected"
  | "paid";

export interface IpcCertificate {
  id: string;
  project_id: string;
  ipc_number: number;
  certificate_type: IpcCertificateType;
  period_from: string;
  period_to: string;
  status: IpcCertificateStatus;
  retention_pct: number;
  advance_recovery_pct: number;
  price_reductions: number;
  other_withholdings: number;
  vat_pct: number;
  gross_amount: number;
  retention_amount: number;
  advance_recovery_amount: number;
  taxable_amount: number;
  vat_amount: number;
  net_payable: number;
  created_by: string;
  approved_by: string | null;
  approved_at: string | null;
  paid_by: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface IpcLineItem {
  id: string;
  ipc_id: string;
  boq_item_id: string;
  boq_line_uid: string;
  prev_cumulative_qty: number;
  current_qty: number;
  cumulative_qty: number;
  contract_unit_price: number;
  current_amount: number;
}

export interface IpcCertificateWithLines extends IpcCertificate {
  lines: IpcLineItem[];
}

export type ProcurementRiskStatus =
  | "incomplete_data"
  | "at_risk"
  | "on_track";

export interface ProcurementRiskAlert {
  procurement_item_id: string;
  project_id: string;
  activity_id: string | null;
  item_name: string;
  discipline: string;
  status: string;
  po_number: string | null;
  po_date: string | null;
  lead_time_days: number | null;
  required_on_site_date: string | null;
  expected_delivery: string | null;
  at_risk_delay_days: number | null;
  risk_status: ProcurementRiskStatus;
  is_po_overdue: boolean | null;
}

export interface ProjectActivity {
  id: string;
  project_id: string;
  boq_item_id: string | null;
  activity_code: string;
  wbs_code: string | null;
  floor_zone: string | null;
  activity_name: string;
  discipline: string;
  boq_weight_pct: number | null;
  unit: string | null;
  planned_qty: number | null;
  planned_cost: number | null;
  duration_days: number | null;
  planned_start: string | null;
  planned_finish: string | null;
  actual_progress_pct: number | null;
  status: string;
  productivity_rate_id: string | null;
  planned_man_hours: number | null;
  created_at: string;
  updated_at: string;
}

export interface ProductivityRateOption {
  id: string;
  label: string;
  discipline: string | null;
  unit: string;
  daily_rate_per_worker: number | null;
}

export interface ProcurementItem {
  id: string;
  project_id: string;
  activity_id: string | null;
  item_name: string;
  discipline: string;
  is_long_lead: boolean;
  submittal_date: string | null;
  approval_date: string | null;
  po_number: string | null;
  po_date: string | null;
  supplier_name: string | null;
  expected_delivery_date: string | null;
  actual_delivery_date: string | null;
  status: string;
  notes: string | null;
  lead_time_days: number | null;
  required_on_site_date: string | null;
  created_at: string;
  updated_at: string;
}

// RPC Input & Output Types
export interface AddMaterialCatalogPriceInput {
  p_item_code: string;
  p_name_ar: string;
  p_discipline: string;
  p_unit: string;
  p_unit_price: number;
  p_name_en?: string | null;
  p_supplier_name?: string | null;
  p_effective_date?: string | null;
  p_deactivate_previous?: boolean;
}

export interface UpsertBoqCostBreakdownMaterialInput {
  material_price_id: string;
  qty_per_unit: number;
}

export interface UpsertBoqCostBreakdownInput {
  p_boq_item_id: string;
  p_material_unit_cost?: number;
  p_labor_unit_cost?: number;
  p_equipment_unit_cost?: number;
  p_subcontractor_unit_cost?: number;
  p_waste_pct?: number;
  p_overhead_pct?: number;
  p_contingency_pct?: number;
  p_productivity_rate_id?: string | null;
  p_notes?: string | null;
  p_materials?: UpsertBoqCostBreakdownMaterialInput[] | null;
  p_reason?: string | null;
}

export interface UpsertBoqCostBreakdownResult {
  boq_item_id: string;
  material_unit_cost: number;
  budget_unit_cost: number;
}

export interface ApproveChangeOrderItemInput {
  boq_item_id?: string;
  item_code?: string;
  contract_qty?: number;
  qty_delta?: number;
  contract_unit_price?: number;
  unit?: string;
  title?: string;
  description?: string;
  discipline?: BoqDiscipline | string;
}

export interface ApproveChangeOrderInput {
  p_change_order_id: string;
  p_items?: ApproveChangeOrderItemInput[] | null;
}

export interface ApproveChangeOrderResult {
  id: string;
  project_id: string;
  status: string;
  approved_by: string | null;
  approved_at: string | null;
  affected_boq_items: number;
}

export interface CreateDraftIpcLineInput {
  boq_item_id: string;
  current_qty: number;
}

export interface CreateDraftIpcInput {
  p_project_id: string;
  p_certificate_type: IpcCertificateType;
  p_period_from: string;
  p_period_to: string;
  p_lines: CreateDraftIpcLineInput[];
  p_retention_pct?: number;
  p_advance_recovery_pct?: number;
  p_price_reductions?: number;
  p_other_withholdings?: number;
  p_vat_pct?: number;
}

export interface TransitionIpcStatusInput {
  p_ipc_id: string;
  p_next_status: Exclude<IpcCertificateStatus, "draft">;
  p_reason?: string | null;
}

export interface CreateProjectWithClientInput {
  p_project_code: string;
  p_project_name: string;
  p_location?: string | null;
  p_baseline_start_date?: string | null;
  p_baseline_end_date?: string | null;
  p_status?: string;
  p_advance_payment_amount?: number | null;
  p_client_id?: string | null;
  p_client_name?: string | null;
  p_vat_number?: string | null;
  p_commercial_reg?: string | null;
  p_client_phone?: string | null;
  p_client_email?: string | null;
  p_client_address?: string | null;
}

export interface UpsertProjectActivityInput {
  p_project_id: string;
  p_activity_code: string;
  p_activity_name: string;
  p_id?: string | null;
  p_boq_item_id?: string | null;
  p_wbs_code?: string | null;
  p_floor_zone?: string | null;
  p_discipline?: string;
  p_boq_weight_pct?: number | null;
  p_unit?: string | null;
  p_planned_qty?: number | null;
  p_planned_cost?: number | null;
  p_duration_days?: number | null;
  p_planned_start?: string | null;
  p_planned_finish?: string | null;
  p_actual_progress_pct?: number | null;
  p_status?: string;
  p_productivity_rate_id?: string | null;
}

export interface UpsertProcurementItemInput {
  p_project_id: string;
  p_item_name: string;
  p_id?: string | null;
  p_activity_id?: string | null;
  p_discipline?: string;
  p_is_long_lead?: boolean;
  p_submittal_date?: string | null;
  p_approval_date?: string | null;
  p_po_number?: string | null;
  p_po_date?: string | null;
  p_supplier_name?: string | null;
  p_expected_delivery_date?: string | null;
  p_actual_delivery_date?: string | null;
  p_status?: string;
  p_notes?: string | null;
  p_lead_time_days?: number | null;
  p_required_on_site_date?: string | null;
}

// ============================================================================
// Variation Orders (Change Orders) & Actual Costs (Migration 000005)
// ============================================================================

export type CostCategory =
  | "material"
  | "labor"
  | "equipment"
  | "subcontractor"
  | "direct_expense";

export interface ChangeOrderRow {
  id: string;
  project_id: string;
  co_number: string;
  description: string;
  schedule_impact_days: number | null;
  status: SiteDailyLogStatus | null;
  rejection_reason: string | null;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string | null;
}

export interface ActualCostRow {
  id: string;
  project_id: string;
  boq_item_id: string;
  cost_date: string;
  category: CostCategory;
  description: string | null;
  amount: number;
  reference_no: string | null;
  is_accrued: boolean | null;
  is_installed: boolean | null;
  status: SiteDailyLogStatus | null;
  created_by: string | null;
  approved_by: string | null;
  created_at: string | null;
  source_supplier_invoice_id?: string | null;
  source_subcontractor_ipc_id?: string | null;
  is_reversal?: boolean;
}

export interface CreateChangeOrderInput {
  p_project_id: string;
  p_co_number: string;
  p_description: string;
  p_schedule_impact_days?: number;
  p_submit?: boolean;
}

export interface RecordActualCostInput {
  p_project_id: string;
  p_boq_item_id: string;
  p_cost_date: string;
  p_category: CostCategory;
  p_amount: number;
  p_description?: string | null;
  p_reference_no?: string | null;
  p_is_accrued?: boolean;
  p_is_installed?: boolean;
  p_idempotency_key?: string | null;
}

// ============================================================================
// Workforce & Loaded Payroll (Migration 000008)
// ============================================================================

export interface WorkerRow {
  id: string;
  worker_code: string;
  full_name: string;
  specialty: string;
  phone: string | null;
  worker_type: "temporary" | "permanent";
  is_active: boolean;
  default_daily_rate: number;
  base_monthly_salary: number;
  monthly_gov_fees: number;
  monthly_other_allowances: number;
  allowances_breakdown: Record<string, number | undefined>;
  paid_months_per_year: number;
  effective_work_months_per_year: number;
  work_days_per_month: number;
  loaded_monthly_cost: number;
  loaded_daily_rate: number;
  notes: string | null;
}

export interface PayrollSheetRow {
  id: string;
  sheet_number: string;
  sheet_type: "temporary_weekly" | "permanent_allocation";
  project_id: string | null;
  period_start: string;
  period_end: string;
  status: "draft" | "approved" | "reversed";
  notes: string | null;
  total_gross_earned: number;
  total_advances: number;
  total_net_payable: number;
  total_allocated_cost: number;
  total_unallocated_cost: number;
  total_paid_amount: number;
  payment_status: "unpaid" | "partial" | "paid";
  approved_at: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
  created_at: string;
}

export interface UnallocatedPermanentCostRow {
  sheet_id: string;
  sheet_number: string;
  period_start: string;
  period_end: string;
  worker_id: string;
  worker_code: string;
  full_name: string;
  specialty: string;
  unallocated_days: number;
  daily_rate_snapshot: number;
  unallocated_cost: number;
}

// ============================================================================
// Custodies & Payment Source (Migration 000009)
// ============================================================================

export interface CustodyHolderBalanceRow {
  custody_holder_id: string;
  holder_code: string;
  full_name: string;
  role_title: string | null;
  phone: string | null;
  is_active: boolean;
  total_issued: number;
  total_spent_and_settled: number;
  total_returned: number;
  total_reimbursed: number;
  current_balance: number;
  is_negative_balance: boolean;
}

export interface CustodyLedgerRow {
  id: string;
  custody_holder_id: string;
  tx_date: string;
  tx_type:
    | "advance_issued"
    | "field_expense"
    | "payroll_settlement"
    | "worker_advance"
    | "return_to_company"
    | "reimbursement"
    | "reversal";
  direction: "in" | "out";
  amount: number;
  project_id: string | null;
  actual_cost_id: string | null;
  payroll_sheet_id: string | null;
  reference_no: string | null;
  notes: string | null;
  created_at: string;
}
