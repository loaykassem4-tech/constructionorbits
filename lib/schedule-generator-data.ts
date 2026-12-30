import "server-only";
import type { AuthenticatedUserProfile } from "./auth";
import { getRiyadhTodayIso } from "./saudi-calendar";
import type {
  ActivityLinkOverride,
  GeneratorBoqLineInput,
  GeneratorProductivityRateInput,
  TradeLinkOverride,
} from "./schedule-generator";
import type { TradeKey } from "./trade-sequence";
import { createSupabaseServerClient } from "./supabase/server";

/**
 * Explicit ZERO-COST column allowlists for Schedule Generator.
 * Never selects contract_unit_price, budget_unit_cost, contract_total, or SAR fields.
 */
export const SCHED_GEN_BOQ_COLUMNS =
  "id, line_uid, version_number, item_code, title, unit, contract_qty, discipline, specialty, measurement_type, section_code";

export const SCHED_GEN_DRAFT_ACTIVITY_COLUMNS =
  "activity_code, boq_line_uid, boq_item_id, boq_version, wbs_trade, wbs_category, task_type, task_name, planned_qty, unit, productivity_rate, rate_source, crews, duration_days, manual_reason, assumptions, warnings, sort_order";

export const SCHED_GEN_DRAFT_LINK_COLUMNS =
  "predecessor_code, successor_code, pred_type, lag_days, link_source, is_assumed";

export interface SavedGeneratedActivityRow {
  activity_code: string;
  boq_line_uid: string | null;
  boq_item_id: string | null;
  boq_version: number | null;
  wbs_trade: string;
  wbs_category: string;
  task_type: string;
  task_name: string;
  planned_qty: number | null;
  unit: string | null;
  productivity_rate: number | null;
  rate_source: string;
  crews: number;
  duration_days: number;
  manual_reason: string | null;
  assumptions: string[];
  warnings: unknown[];
  sort_order: number;
}

export interface SavedGeneratedLinkRow {
  predecessor_code: string;
  successor_code: string;
  pred_type: "PR_FS" | "PR_SS" | "PR_FF" | "PR_SF";
  lag_days: number;
  link_source: string;
  is_assumed: boolean;
}

export interface SavedGeneratedDraftPayload {
  id: string;
  projectId: string;
  boqVersion: number;
  status: "draft" | "active" | "archived";
  dataDate: string;
  projectStartDate: string;
  calendarConfig: Record<string, unknown>;
  tradeSequence: TradeKey[];
  tradeLinks: TradeLinkOverride[];
  updatedAt: string;
  activatedAt: string | null;
  activities: SavedGeneratedActivityRow[];
  links: SavedGeneratedLinkRow[];
}

export interface ScheduleGeneratorContextPayload {
  canGenerateAndSave: boolean;
  canExportExcelPrint: boolean;
  projectId: string;
  projectName: string;
  projectCode: string;
  defaultStartDate: string;
  todayIso: string;
  latestBoqVersion: number;
  boqLines: GeneratorBoqLineInput[];
  productivityRates: GeneratorProductivityRateInput[];
  existingDraft: SavedGeneratedDraftPayload | null;
  existingActive: SavedGeneratedDraftPayload | null;
  schemaMissing?: boolean;
  error?: string;
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function isSchemaMissingErr(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  return /generated_schedule_drafts|generated_schedule_activities|generated_schedule_links/i.test(
    err.message ?? ""
  );
}

/**
 * Loads Schedule Generator context strictly scoped by role:
 * - `admin`, `pm`, `tech_office`: full zero-cost BOQ + rates + drafts/active.
 * - `site_engineer`: assigned projects only, read-only saved generated schedule (no BOQ/rates).
 * - `finance`, `procurement`: returns `null` (no access in 10B).
 */
export async function loadScheduleGeneratorContext(
  user: AuthenticatedUserProfile,
  projectId: string,
  options?: {
    projectName?: string | null;
    projectCode?: string | null;
    baselineStartDate?: string | null;
  }
): Promise<ScheduleGeneratorContextPayload | null> {
  const isGeneratorRole =
    user.role === "admin" || user.role === "pm" || user.role === "tech_office";
  const isSiteEngineer = user.role === "site_engineer";

  // finance & procurement have NO access to 10B Schedule Generator
  if (!isGeneratorRole && !isSiteEngineer) {
    return null;
  }

  const todayIso = getRiyadhTodayIso();
  const defaultStartDate = options?.baselineStartDate ?? todayIso;
  const supabase = await createSupabaseServerClient();

  // Fail-closed scoping for site_engineer
  if (isSiteEngineer) {
    const { data: canRead, error: scopeErr } = await supabase.rpc(
      "can_read_project",
      { p_project_id: projectId }
    );
    if (scopeErr || canRead !== true) {
      return null;
    }
  }

  let schemaMissing = false;
  let existingDraft: SavedGeneratedDraftPayload | null = null;
  let existingActive: SavedGeneratedDraftPayload | null = null;

  try {
    const { data: draftRows, error: draftErr } = await supabase
      .from("generated_schedule_drafts")
      .select(
        "id, project_id, boq_version, status, data_date, project_start_date, calendar_config, trade_sequence, trade_links, updated_at, activated_at"
      )
      .eq("project_id", projectId)
      .in("status", ["draft", "active"])
      .order("updated_at", { ascending: false });

    if (draftErr) {
      if (isSchemaMissingErr(draftErr)) {
        schemaMissing = true;
      }
    } else if (draftRows && draftRows.length > 0) {
      for (const d of draftRows as Array<Record<string, unknown>>) {
        const draftId = String(d.id);
        const [actRes, linkRes] = await Promise.all([
          supabase
            .from("generated_schedule_activities")
            .select(SCHED_GEN_DRAFT_ACTIVITY_COLUMNS)
            .eq("draft_id", draftId)
            .order("sort_order", { ascending: true }),
          supabase
            .from("generated_schedule_links")
            .select(SCHED_GEN_DRAFT_LINK_COLUMNS)
            .eq("draft_id", draftId),
        ]);

        const payload: SavedGeneratedDraftPayload = {
          id: draftId,
          projectId: String(d.project_id),
          boqVersion: toNum(d.boq_version, 1),
          status: (d.status as "draft" | "active" | "archived") ?? "draft",
          dataDate: String(d.data_date ?? todayIso),
          projectStartDate: String(d.project_start_date ?? defaultStartDate),
          calendarConfig: (d.calendar_config as Record<string, unknown>) ?? {},
          tradeSequence: Array.isArray(d.trade_sequence)
            ? (d.trade_sequence as TradeKey[])
            : [],
          tradeLinks: Array.isArray(d.trade_links)
            ? (d.trade_links as TradeLinkOverride[])
            : [],
          updatedAt: String(d.updated_at ?? ""),
          activatedAt:
            typeof d.activated_at === "string" ? d.activated_at : null,
          activities: ((actRes.data ?? []) as Array<Record<string, unknown>>).map(
            (a) => ({
              activity_code: String(a.activity_code ?? ""),
              boq_line_uid:
                typeof a.boq_line_uid === "string" ? a.boq_line_uid : null,
              boq_item_id:
                typeof a.boq_item_id === "string" ? a.boq_item_id : null,
              boq_version: toNullableNum(a.boq_version),
              wbs_trade: String(a.wbs_trade ?? "unclassified"),
              wbs_category: String(a.wbs_category ?? ""),
              task_type: String(a.task_type ?? "TT_Task"),
              task_name: String(a.task_name ?? ""),
              planned_qty: toNullableNum(a.planned_qty),
              unit: typeof a.unit === "string" ? a.unit : null,
              productivity_rate: toNullableNum(a.productivity_rate),
              rate_source: String(a.rate_source ?? "manual"),
              crews: toNum(a.crews, 1),
              duration_days: toNum(a.duration_days, 0),
              manual_reason:
                typeof a.manual_reason === "string" ? a.manual_reason : null,
              assumptions: Array.isArray(a.assumptions)
                ? (a.assumptions as string[])
                : [],
              warnings: Array.isArray(a.warnings) ? a.warnings : [],
              sort_order: toNum(a.sort_order, 0),
            })
          ),
          links: ((linkRes.data ?? []) as SavedGeneratedLinkRow[]).map((l) => ({
            predecessor_code: l.predecessor_code,
            successor_code: l.successor_code,
            pred_type: l.pred_type,
            lag_days: toNum(l.lag_days, 0),
            link_source: l.link_source,
            is_assumed: Boolean(l.is_assumed),
          })),
        };

        if (payload.status === "draft" && !existingDraft) {
          existingDraft = payload;
        } else if (payload.status === "active" && !existingActive) {
          existingActive = payload;
        }
      }
    }
  } catch {
    // Non-fatal: surface empty drafts
  }

  // site_engineer receives read-only saved schedule only (zero BOQ/rates queried)
  if (isSiteEngineer) {
    return {
      canGenerateAndSave: false,
      canExportExcelPrint: true,
      projectId,
      projectName: options?.projectName ?? "",
      projectCode: options?.projectCode ?? "",
      defaultStartDate,
      todayIso,
      latestBoqVersion: existingActive?.boqVersion ?? existingDraft?.boqVersion ?? 0,
      boqLines: [],
      productivityRates: [],
      existingDraft,
      existingActive,
      schemaMissing,
    };
  }

  // admin, pm, tech_office: fetch latest BOQ version (ZERO cost columns) + productivity rates
  let latestBoqVersion = 0;
  let boqLines: GeneratorBoqLineInput[] = [];
  let productivityRates: GeneratorProductivityRateInput[] = [];

  try {
    const [boqRes, ratesRes, breakdownsRes] = await Promise.all([
      supabase
        .from("boq_items")
        .select(SCHED_GEN_BOQ_COLUMNS)
        .eq("project_id", projectId)
        .order("version_number", { ascending: false })
        .order("item_code", { ascending: true })
        .limit(5000),
      supabase
        .from("productivity_rates")
        .select("*")
        .limit(500),
      supabase
        .from("boq_cost_breakdowns")
        .select("boq_item_id, productivity_rate_id")
        .not("productivity_rate_id", "is", null)
        .limit(5000),
    ]);

    const rateLinkByBoqId = new Map<string, string>();
    for (const b of (breakdownsRes.data ?? []) as Array<{
      boq_item_id?: string;
      productivity_rate_id?: string;
    }>) {
      if (b.boq_item_id && b.productivity_rate_id) {
        rateLinkByBoqId.set(b.boq_item_id, b.productivity_rate_id);
      }
    }

    const rawBoq = (boqRes.data ?? []) as Array<Record<string, unknown>>;
    for (const r of rawBoq) {
      const v = toNum(r.version_number, 0);
      if (v > latestBoqVersion) latestBoqVersion = v;
    }

    const latestRows = rawBoq.filter(
      (r) => toNum(r.version_number, 0) === latestBoqVersion
    );

    boqLines = latestRows.map((r, idx) => {
      const boqItemId = String(r.id ?? "");
      return {
        boqItemId,
        boqLineUid: String(r.line_uid ?? r.id ?? ""),
        boqVersion: latestBoqVersion,
        itemCode: String(r.item_code ?? ""),
        title: String(r.title ?? ""),
        unit: typeof r.unit === "string" ? r.unit : null,
        plannedQty: toNum(r.contract_qty, 0),
        discipline: typeof r.discipline === "string" ? r.discipline : null,
        specialty: typeof r.specialty === "string" ? r.specialty : null,
        category: typeof r.section_code === "string" ? r.section_code : null,
        measurementType:
          typeof r.measurement_type === "string" ? r.measurement_type : "quantity",
        productivityRateId: rateLinkByBoqId.get(boqItemId) ?? null,
        lineOrder: idx,
      };
    });

    productivityRates = (
      (ratesRes.data ?? []) as Array<Record<string, unknown>>
    ).map((r) => ({
      id: String(r.id ?? ""),
      label:
        (typeof r.activity_name === "string" && r.activity_name) ||
        (typeof r.task_name === "string" && r.task_name) ||
        (typeof r.name === "string" && r.name) ||
        (typeof r.description === "string" && r.description) ||
        (typeof r.trade === "string" && r.trade) ||
        String(r.id ?? "").slice(0, 8),
      unit: String(r.unit ?? ""),
      discipline: typeof r.discipline === "string" ? r.discipline : null,
      dailyRatePerWorker: toNullableNum(r.daily_rate_per_worker),
    }));
  } catch {
    return {
      canGenerateAndSave: true,
      canExportExcelPrint: true,
      projectId,
      projectName: options?.projectName ?? "",
      projectCode: options?.projectCode ?? "",
      defaultStartDate,
      todayIso,
      latestBoqVersion: 0,
      boqLines: [],
      productivityRates: [],
      existingDraft,
      existingActive,
      schemaMissing,
      error: "Failed to load BOQ items or productivity rates.",
    };
  }

  return {
    canGenerateAndSave: true,
    canExportExcelPrint: true,
    projectId,
    projectName: options?.projectName ?? "",
    projectCode: options?.projectCode ?? "",
    defaultStartDate,
    todayIso,
    latestBoqVersion,
    boqLines,
    productivityRates,
    existingDraft,
    existingActive,
    schemaMissing,
  };
}

export type { ActivityLinkOverride };
