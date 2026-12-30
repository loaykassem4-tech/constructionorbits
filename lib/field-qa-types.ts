import type { Locale } from "./i18n";
import type { UserRole } from "./permissions";

// ----------------------------------------------------------------------------
// Inspection Requests (WIR / MIR)
// ----------------------------------------------------------------------------
export const INSPECTION_TYPES = ["WIR", "MIR"] as const;
export type InspectionType = (typeof INSPECTION_TYPES)[number];

export const INSPECTION_DISCIPLINES = [
  "civil",
  "architectural",
  "electrical",
  "mechanical",
  "plumbing",
  "hvac",
  "fire_fighting",
  "other",
] as const;
export type InspectionDiscipline = (typeof INSPECTION_DISCIPLINES)[number];

export const INSPECTION_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "approved_with_comments",
  "rejected",
  "cancelled",
] as const;
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];

export interface InspectionRequestRow {
  id: string;
  project_id: string;
  boq_item_id: string | null;
  boq_line_uid: string | null;
  request_type: InspectionType;
  reference_no: string;
  revision_no: number;
  previous_revision_id: string | null;
  title: string;
  location_area: string;
  discipline: InspectionDiscipline;
  status: InspectionStatus;
  requested_by: string;
  requested_date: string;
  required_inspection_date: string;
  submitted_at: string | null;
  inspected_date: string | null;
  consultant_name: string | null;
  consultant_remarks: string | null;
  decided_by: string | null;
  decided_at: string | null;
  comments_closed_at: string | null;
  comments_closed_by: string | null;
  drawing_revision_id?: string | null;
  created_at: string;
  updated_at: string;
}

export const INSPECTION_STATUS_LABELS: Record<
  InspectionStatus,
  { ar: string; en: string; badgeClass: string }
> = {
  draft: {
    ar: "مسودة",
    en: "Draft",
    badgeClass:
      "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30",
  },
  submitted: {
    ar: "مقدّم للاستشاري",
    en: "Submitted",
    badgeClass:
      "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
  },
  approved: {
    ar: "معتمد",
    en: "Approved",
    badgeClass:
      "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
  },
  approved_with_comments: {
    ar: "معتمد بملاحظات",
    en: "Approved w/ Comments",
    badgeClass:
      "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30",
  },
  rejected: {
    ar: "مرفوض",
    en: "Rejected",
    badgeClass:
      "bg-red-50 text-red-800 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30",
  },
  cancelled: {
    ar: "ملغى",
    en: "Cancelled",
    badgeClass:
      "bg-slate-100 text-slate-500 ring-1 ring-inset ring-slate-200 dark:bg-slate-600/20 dark:text-slate-400 dark:ring-slate-500/30",
  },
};

export const INSPECTION_DISCIPLINE_LABELS: Record<
  InspectionDiscipline,
  { ar: string; en: string }
> = {
  civil: { ar: "مدني", en: "Civil" },
  architectural: { ar: "معماري", en: "Architectural" },
  electrical: { ar: "كهربائي", en: "Electrical" },
  mechanical: { ar: "ميكانيكي", en: "Mechanical" },
  plumbing: { ar: "سباكة", en: "Plumbing" },
  hvac: { ar: "تكييف وتهوية", en: "HVAC" },
  fire_fighting: { ar: "مكافحة حريق", en: "Fire Fighting" },
  other: { ar: "أخرى", en: "Other" },
};

export function isInspectionOverdue(
  row: Pick<InspectionRequestRow, "status" | "required_inspection_date">,
  riyadhToday: string
): boolean {
  return (
    row.status === "submitted" &&
    row.required_inspection_date.slice(0, 10) < riyadhToday
  );
}

export function hasOpenInspectionComments(
  row: Pick<InspectionRequestRow, "status" | "comments_closed_at">
): boolean {
  return (
    row.status === "approved_with_comments" && row.comments_closed_at === null
  );
}

export function canRoleCreateInspection(role: UserRole): boolean {
  return (
    role === "admin" ||
    role === "pm" ||
    role === "tech_office" ||
    role === "site_engineer"
  );
}

export function canRoleDecideInspection(role: UserRole): boolean {
  return role === "admin" || role === "pm" || role === "tech_office";
}

export function canRoleCancelInspectionDraft(
  role: UserRole,
  requestedBy: string,
  currentUserId: string
): boolean {
  if (role === "admin" || role === "pm" || role === "tech_office") return true;
  return role === "site_engineer" && requestedBy === currentUserId;
}

// ----------------------------------------------------------------------------
// Site Instructions & Project Delays / EOT Register
// ----------------------------------------------------------------------------
export const DELAY_RECORD_TYPES = ["site_instruction", "delay_event"] as const;
export type DelayRecordType = (typeof DELAY_RECORD_TYPES)[number];

export const DELAY_CAUSE_CATEGORIES = [
  "client",
  "consultant",
  "contractor",
  "supplier",
  "authority",
  "weather",
  "force_majeure",
] as const;
export type DelayCauseCategory = (typeof DELAY_CAUSE_CATEGORIES)[number];

export const DELAY_STATUSES = [
  "open",
  "under_review",
  "submitted_eot",
  "approved",
  "rejected",
  "closed",
] as const;
export type DelayStatus = (typeof DELAY_STATUSES)[number];

export interface ProjectDelayRow {
  id: string;
  project_id: string;
  change_order_id: string | null;
  record_type: DelayRecordType;
  reference_no: string;
  title: string;
  description: string;
  cause_category: DelayCauseCategory;
  issued_by_name: string | null;
  start_date: string;
  end_date: string | null;
  awareness_date: string;
  notice_period_days: number;
  notice_due_date: string;
  notice_sent_date: string | null;
  claimed_eot_days: number;
  approved_eot_days: number | null;
  cost_impact_flag: boolean;
  status: DelayStatus;
  decision_date: string | null;
  decision_remarks: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export const DELAY_RECORD_TYPE_LABELS: Record<
  DelayRecordType,
  { ar: string; en: string }
> = {
  site_instruction: { ar: "توجيه موقعي (SI)", en: "Site Instruction (SI)" },
  delay_event: { ar: "حدث تأخير (DE)", en: "Delay Event (DE)" },
};

export const DELAY_CAUSE_LABELS: Record<
  DelayCauseCategory,
  { ar: string; en: string }
> = {
  client: { ar: "المالك / العميل", en: "Client" },
  consultant: { ar: "الاستشاري", en: "Consultant" },
  contractor: { ar: "المقاول", en: "Contractor" },
  supplier: { ar: "المورد", en: "Supplier" },
  authority: { ar: "جهات حكومية", en: "Authority" },
  weather: { ar: "أحوال جوية", en: "Weather" },
  force_majeure: { ar: "قوة قاهرة", en: "Force Majeure" },
};

export const DELAY_STATUS_LABELS: Record<
  DelayStatus,
  { ar: string; en: string; badgeClass: string }
> = {
  open: {
    ar: "مفتوح",
    en: "Open",
    badgeClass:
      "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/30",
  },
  under_review: {
    ar: "قيد المراجعة الداخلية",
    en: "Under Review",
    badgeClass:
      "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30",
  },
  submitted_eot: {
    ar: "مطالبة تمديد مقدّمة",
    en: "EOT Submitted",
    badgeClass:
      "bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30",
  },
  approved: {
    ar: "معتمد",
    en: "Approved",
    badgeClass:
      "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30",
  },
  rejected: {
    ar: "مرفوض",
    en: "Rejected",
    badgeClass:
      "bg-red-50 text-red-800 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30",
  },
  closed: {
    ar: "مغلق",
    en: "Closed",
    badgeClass:
      "bg-slate-100 text-slate-500 ring-1 ring-inset ring-slate-200 dark:bg-slate-600/20 dark:text-slate-400 dark:ring-slate-500/30",
  },
};

export type DelayNoticeUrgency = "none" | "due_soon" | "overdue";

export function getDelayNoticeUrgency(
  row: Pick<ProjectDelayRow, "notice_due_date" | "notice_sent_date" | "status">,
  riyadhToday: string
): DelayNoticeUrgency {
  if (row.notice_sent_date) return "none";
  if (row.status === "approved" || row.status === "rejected" || row.status === "closed") {
    return "none";
  }
  const dueMs = Date.parse(`${row.notice_due_date.slice(0, 10)}T00:00:00Z`);
  const todayMs = Date.parse(`${riyadhToday.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(dueMs) || !Number.isFinite(todayMs)) return "none";
  const diffDays = Math.round((dueMs - todayMs) / 86_400_000);
  if (diffDays < 0) return "overdue";
  if (diffDays <= 7) return "due_soon";
  return "none";
}

export function canRoleManageEot(role: UserRole): boolean {
  return role === "admin" || role === "pm" || role === "tech_office";
}

export function canRoleCreateDelay(role: UserRole): boolean {
  return (
    role === "admin" ||
    role === "pm" ||
    role === "tech_office" ||
    role === "site_engineer"
  );
}

export function getRiyadhTodayIso(): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date());
}

export function pickLabel(
  entry: { ar: string; en: string },
  locale: Locale = "ar"
): string {
  return entry[locale];
}
