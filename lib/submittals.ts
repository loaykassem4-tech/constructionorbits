import type { Locale } from "./i18n";

export const SUBMITTAL_TYPES = ["SD", "MS"] as const;
export type SubmittalType = (typeof SUBMITTAL_TYPES)[number];

export const SUBMITTAL_DISCIPLINES = [
  "civil",
  "architectural",
  "structural",
  "electrical",
  "mechanical",
  "plumbing",
  "hvac",
  "fire_fighting",
  "landscape",
  "other",
] as const;
export type SubmittalDiscipline = (typeof SUBMITTAL_DISCIPLINES)[number];

export const SUBMITTAL_REVISION_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "approved_as_noted",
  "revise_and_resubmit",
  "rejected",
  "superseded",
] as const;
export type SubmittalRevisionStatus =
  (typeof SUBMITTAL_REVISION_STATUSES)[number];

export type SubmittalDecision =
  | "approved"
  | "approved_as_noted"
  | "revise_and_resubmit"
  | "rejected";

export interface SubmittalRow {
  id: string;
  project_id: string;
  submittal_type: SubmittalType;
  submittal_no: string;
  title: string;
  discipline: SubmittalDiscipline;
  description: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface SubmittalRevisionRow {
  id: string;
  submittal_id: string;
  project_id: string;
  revision_no: number;
  revision_code: string;
  status: SubmittalRevisionStatus;
  submitted_date: string | null;
  required_response_date: string | null;
  consultant_decision_date: string | null;
  consultant_name: string | null;
  consultant_comments: string | null;
  superseded_by_revision_id: string | null;
  created_by: string;
  submitted_by: string | null;
  submitted_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

export function getSubmittalDisciplineLabel(
  discipline: SubmittalDiscipline,
  locale: Locale = "ar"
): string {
  const labels: Record<SubmittalDiscipline, { ar: string; en: string }> = {
    civil: { ar: "مدني", en: "Civil" },
    architectural: { ar: "معماري", en: "Architectural" },
    structural: { ar: "إنشائي", en: "Structural" },
    electrical: { ar: "كهربائي", en: "Electrical" },
    mechanical: { ar: "ميكانيكي", en: "Mechanical" },
    plumbing: { ar: "سباكة", en: "Plumbing" },
    hvac: { ar: "تكييف وتهوية", en: "HVAC" },
    fire_fighting: { ar: "مكافحة حريق", en: "Fire Fighting" },
    landscape: { ar: "تنسيق مواقع", en: "Landscape" },
    other: { ar: "أخرى", en: "Other" },
  };
  return labels[discipline][locale];
}

export function isSubmittalRevisionOverdue(
  rev: Pick<SubmittalRevisionRow, "status" | "required_response_date">,
  todayIso: string
): boolean {
  if (rev.status !== "submitted") return false;
  if (!rev.required_response_date) return false;
  return rev.required_response_date < todayIso;
}

export function isSubmittalRevisionApproved(
  status: SubmittalRevisionStatus
): boolean {
  return status === "approved" || status === "approved_as_noted";
}

export function doesDecisionSupersedePrior(
  decision: SubmittalDecision
): boolean {
  return decision === "approved" || decision === "approved_as_noted";
}

export function getSubmittalTypeLabel(
  type: SubmittalType,
  locale: Locale = "ar"
): string {
  if (locale === "en") {
    return type === "SD" ? "Shop Drawing (SD)" : "Material Submittal (MS)";
  }
  return type === "SD" ? "مخطط تنفيذي (SD)" : "اعتماد مواد (MS)";
}

export function getSubmittalStatusLabel(
  status: SubmittalRevisionStatus,
  locale: Locale = "ar"
): string {
  const labels: Record<SubmittalRevisionStatus, { ar: string; en: string }> = {
    draft: { ar: "مسودة", en: "Draft" },
    submitted: { ar: "مُرسل للاستشاري", en: "Submitted" },
    approved: { ar: "معتمد", en: "Approved" },
    approved_as_noted: { ar: "معتمد مع ملاحظات", en: "Approved as Noted" },
    revise_and_resubmit: { ar: "تعديل وإعادة تقديم", en: "Revise & Resubmit" },
    rejected: { ar: "مرفوض", en: "Rejected" },
    superseded: { ar: "مستبدل بإصدار أحدث", en: "Superseded" },
  };
  return labels[status][locale];
}

export function getSubmittalStatusBadgeClass(
  status: SubmittalRevisionStatus
): string {
  switch (status) {
    case "approved":
      return "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30";
    case "approved_as_noted":
      return "bg-teal-50 text-teal-800 ring-1 ring-inset ring-teal-200 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-400/30";
    case "submitted":
      return "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/30";
    case "revise_and_resubmit":
      return "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30";
    case "rejected":
      return "bg-red-50 text-red-800 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30";
    case "superseded":
      return "bg-slate-200 text-slate-700 ring-1 ring-inset ring-slate-300 dark:bg-slate-500/20 dark:text-slate-300 dark:ring-slate-400/30";
    default:
      return "bg-muted text-muted-foreground ring-1 ring-inset ring-border";
  }
}
