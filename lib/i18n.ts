/**
 * Minimal type-safe bilingual (AR/EN) dictionary for new COC features.
 * Default locale is Arabic ("ar") matching app/layout.tsx (dir="rtl").
 */

export type Locale = "ar" | "en";

export const DEFAULT_LOCALE: Locale = "ar";

export function getLocaleDir(locale: Locale): "rtl" | "ltr" {
  return locale === "ar" ? "rtl" : "ltr";
}

export const XER_MESSAGES = {
  // Parser errors
  err_empty_file: {
    ar: "الملف فارغ ولا يحتوي على أي بيانات.",
    en: "The file is empty and contains no data.",
  },
  err_oversized_file: {
    ar: "حجم الملف يتجاوز الحد المسموح به (50 ميجابايت).",
    en: "File size exceeds the maximum allowed limit (50 MB).",
  },
  err_not_xer: {
    ar: "الملف ليس بصيغة Primavera P6 XER صالحة (ترويسة ERMHDR مفقودة).",
    en: "File is not a valid Primavera P6 XER file (missing ERMHDR header).",
  },
  err_truncated: {
    ar: "الملف مبتور أو غير مكتمل (علامة النهاية %E مفقودة أو جدول بدون حقول %F).",
    en: "File appears truncated or incomplete (missing %E marker or table without %F fields).",
  },
  err_no_projects: {
    ar: "لم يتم العثور على أي مشروع (جدول PROJECT) داخل الملف.",
    en: "No project (PROJECT table) was found in the file.",
  },
  err_no_tasks: {
    ar: "لم يتم العثور على أي أنشطة (جدول TASK) للمشروع المحدد.",
    en: "No activities (TASK table) were found for the selected project.",
  },
  err_limit_tasks: {
    ar: "عدد الأنشطة يتجاوز الحد المسموح به (15,000 نشاط).",
    en: "Activity count exceeds the maximum allowed limit (15,000 tasks).",
  },
  err_limit_preds: {
    ar: "عدد العلاقات المنطقية يتجاوز الحد المسموح به (30,000 علاقة).",
    en: "Predecessor link count exceeds the maximum allowed limit (30,000 links).",
  },
  err_limit_wbs: {
    ar: "عدد عناصر هيكل تجزئة العمل (WBS) يتجاوز الحد المسموح به (3,000 عنصر).",
    en: "WBS node count exceeds the maximum allowed limit (3,000 nodes).",
  },
  err_invalid_project_selection: {
    ar: "المشروع المحدد غير موجود داخل ملف XER.",
    en: "Selected project ID was not found inside the XER file.",
  },
  err_malformed_row: {
    ar: "تم العثور على صف تالف داخل الملف.",
    en: "A malformed row was found in the file.",
  },

  // UI Headings & Controls
  section_title: {
    ar: "جدول Primavera P6 (.xer)",
    en: "Primavera P6 Schedule (.xer)",
  },
  section_subtitle: {
    ar: "استيراد محلي آمن من المتصفح (SHA-256) مع معاينة كاملة قبل الحفظ دون المساس بالأنشطة اليدوية.",
    en: "Client-side parsing (SHA-256) with full preview before import. Manual activities are never modified.",
  },
  drop_title: {
    ar: "اسحب وأفلت ملف .xer هنا أو انقر للاختيار",
    en: "Drag & drop a .xer file here or click to browse",
  },
  drop_hint: {
    ar: "الحد الأقصى: 50 ميجابايت • 15,000 نشاط • 30,000 علاقة • 3,000 WBS",
    en: "Max limits: 50 MB • 15,000 tasks • 30,000 links • 3,000 WBS nodes",
  },
  encoding_label: {
    ar: "ترميز الملف",
    en: "File encoding",
  },
  encoding_auto: {
    ar: "تلقائي (Auto)",
    en: "Auto-detect",
  },
  encoding_utf8: {
    ar: "UTF-8",
    en: "UTF-8",
  },
  encoding_win1256: {
    ar: "Windows-1256 (عربي)",
    en: "Windows-1256 (Arabic)",
  },
  encoding_win1252: {
    ar: "Windows-1252 (لاتيني)",
    en: "Windows-1252 (Western)",
  },
  select_project_label: {
    ar: "اختر المشروع من الملف (يحتوي الملف على عدة مشاريع)",
    en: "Select project from file (multiple projects detected)",
  },
  btn_confirm_import: {
    ar: "تأكيد الاستيراد والتفعيل",
    en: "Confirm Import & Activate",
  },
  btn_cancel_preview: {
    ar: "إلغاء المعاينة",
    en: "Cancel Preview",
  },
  btn_importing: {
    ar: "جاري الاستيراد...",
    en: "Importing...",
  },
  btn_parsing: {
    ar: "جاري قراءة الملف محلياً...",
    en: "Parsing file locally...",
  },
  btn_activate_batch: {
    ar: "تفعيل هذا الإصدار",
    en: "Activate Batch",
  },
  badge_active: {
    ar: "نشط",
    en: "Active",
  },
  badge_preview: {
    ar: "معاينة قبل الحفظ",
    en: "Preview",
  },
  badge_critical_float: {
    ar: "حرج (Float ≤ 0)",
    en: "Critical (Float ≤ 0)",
  },
  badge_critical_driving: {
    ar: "حرج (Driving)",
    en: "Critical (Driving)",
  },
  badge_critical_both: {
    ar: "حرج (Float ≤ 0 + Driving)",
    en: "Critical (Float ≤ 0 + Driving)",
  },
  badge_near_critical: {
    ar: "شبه حرج",
    en: "Near-Critical",
  },
  badge_milestone: {
    ar: "معلم (Milestone)",
    en: "Milestone",
  },
  badge_complete: {
    ar: "مكتمل",
    en: "Complete",
  },
  badge_float_na: {
    ar: "N/A (فارغ)",
    en: "N/A (empty)",
  },
  kpi_tasks: {
    ar: "إجمالي الأنشطة",
    en: "Total Activities",
  },
  kpi_milestones: {
    ar: "المعالم (Milestones)",
    en: "Milestones",
  },
  kpi_critical: {
    ar: "الأنشطة الحرجة",
    en: "Critical Activities",
  },
  kpi_duration_days: {
    ar: "مدة المشروع (يوم تقويمي)",
    en: "Duration (calendar days)",
  },
  kpi_data_date: {
    ar: "تاريخ البيانات (Data Date)",
    en: "Data Date",
  },
  kpi_date_range: {
    ar: "النطاق الزمني",
    en: "Date Range",
  },
  filter_all: {
    ar: "الكل",
    en: "All",
  },
  filter_critical: {
    ar: "حرجة",
    en: "Critical",
  },
  filter_near_critical: {
    ar: "شبه حرجة (≤ 5 أيام عمل)",
    en: "Near-Critical (≤ 5 wd)",
  },
  filter_milestones: {
    ar: "معالم",
    en: "Milestones",
  },
  filter_wbs_all: {
    ar: "كل عناصر WBS",
    en: "All WBS",
  },
  search_placeholder: {
    ar: "بحث بالكود أو اسم النشاط...",
    en: "Search by code or activity name...",
  },
  warnings_title: {
    ar: "تحذيرات جودة البيانات",
    en: "Data Quality Warnings",
  },
  batches_title: {
    ar: "سجل الإصدارات المستوردة",
    en: "Imported Schedule Batches",
  },
  empty_schedule: {
    ar: "لا يوجد جدول Primavera P6 مستورد لهذا المشروع بعد.",
    en: "No Primavera P6 schedule has been imported for this project yet.",
  },
  idempotent_notice: {
    ar: "هذا الملف مستورد مسبقاً بنفس البصمة (SHA-256)؛ لم يتم إنشاء أي سجلات جديدة.",
    en: "This exact file (SHA-256) was already imported; no duplicate batch was created.",
  },
  hours_suffix: {
    ar: "ساعة",
    en: "hr",
  },
  days_suffix: {
    ar: "يوم عمل",
    en: "wd",
  },
  col_code: {
    ar: "الكود",
    en: "Code",
  },
  col_name: {
    ar: "اسم النشاط",
    en: "Activity Name",
  },
  col_status: {
    ar: "الحالة",
    en: "Status",
  },
  col_planned: {
    ar: "المخطط",
    en: "Planned",
  },
  col_duration: {
    ar: "المدة / المتبقي",
    en: "Duration / Rem.",
  },
  col_float: {
    ar: "الفائض الكلي (TF)",
    en: "Total Float (TF)",
  },
  col_criticality: {
    ar: "الحرجية",
    en: "Criticality",
  },
  col_preds: {
    ar: "العلاقات السابقة",
    en: "Predecessors",
  },
  prev_page: {
    ar: "السابق",
    en: "Previous",
  },
  next_page: {
    ar: "التالي",
    en: "Next",
  },
} as const;

export type XerMessageKey = keyof typeof XER_MESSAGES;

export function tXer(key: XerMessageKey, locale: Locale = DEFAULT_LOCALE): string {
  return XER_MESSAGES[key][locale];
}

export const EXPORT_MESSAGES = {
  btn_excel: {
    ar: "تصدير Excel",
    en: "Export Excel",
  },
  btn_csv: {
    ar: "تصدير CSV",
    en: "Export CSV",
  },
  btn_excel_all: {
    ar: "تصدير الكل (Excel)",
    en: "Export All (Excel)",
  },
  btn_csv_sheets: {
    ar: "كشوف الأجور (CSV)",
    en: "Payroll Sheets (CSV)",
  },
  btn_csv_unallocated: {
    ar: "غير محمّلة (CSV)",
    en: "Unallocated (CSV)",
  },
  btn_csv_holders: {
    ar: "الأرصدة (CSV)",
    en: "Balances (CSV)",
  },
  btn_csv_ledger: {
    ar: "الدفتر (CSV)",
    en: "Ledger (CSV)",
  },
  sheet_boq_margin: {
    ar: "بنود BOQ والهوامش",
    en: "BOQ & Margin",
  },
  sheet_payroll_sheets: {
    ar: "كشوف الأجور",
    en: "Payroll Sheets",
  },
  sheet_unallocated_costs: {
    ar: "تكاليف غير محمّلة",
    en: "Unallocated Costs",
  },
  sheet_custody_holders: {
    ar: "أرصدة العُهَد",
    en: "Custody Balances",
  },
  sheet_custody_ledger: {
    ar: "دفتر حركات العُهَد",
    en: "Custody Ledger",
  },
  sheet_xer_activities: {
    ar: "أنشطة P6 XER",
    en: "P6 XER Activities",
  },
} as const;

export type ExportMessageKey = keyof typeof EXPORT_MESSAGES;

export function tExport(
  key: ExportMessageKey,
  locale: Locale = DEFAULT_LOCALE
): string {
  return EXPORT_MESSAGES[key][locale];
}

export const PRINT_MESSAGES = {
  back: {
    ar: "العودة",
    en: "Back",
  },
  print_button: {
    ar: "طباعة التقرير (A4)",
    en: "Print Report (A4)",
  },
  orientation_portrait: {
    ar: "A4 عمودي (Portrait)",
    en: "A4 Portrait",
  },
  orientation_landscape: {
    ar: "A4 أفقي (Landscape)",
    en: "A4 Landscape",
  },
  printed_at: {
    ar: "تاريخ الطباعة",
    en: "Printed at",
  },
  signature_line: {
    ar: "التوقيع / التاريخ",
    en: "Signature / Date",
  },
  calendar_note: {
    ar: "التقويم الميلادي • أرقام لاتينية • توقيت الرياض",
    en: "Gregorian calendar • Latin numerals • Asia/Riyadh",
  },
  due_to_supervisor: {
    ar: "مستحق للمشرف للتعويض",
    en: "Due to Supervisor for Reimbursement",
  },
  pending_or_engine: {
    ar: "غير متاح (بانتظار محرك التحسين Optimization Engine)",
    en: "N/A (Pending Optimization Engine)",
  },
  vat_basis_net: {
    ar: "صافي (غير شامل ضريبة القيمة المضافة)",
    en: "Net (excluding VAT)",
  },
  scope_parent_rollup: {
    ar: "تجميع المشروع الرئيسي والمشاريع الفرعية (Parent Roll-up)",
    en: "Parent Roll-up",
  },
  scope_single_project: {
    ar: "مشروع مفرد (Single Project)",
    en: "Single Project",
  },
  print_custody_settlement: {
    ar: "كشف تصفية العهدة",
    en: "Custody Settlement",
  },
  print_profitability: {
    ar: "تقرير الربحية والمخاطر",
    en: "Profitability & Risk",
  },
  print_payroll: {
    ar: "طباعة كشف الأجور",
    en: "Print Payroll",
  },
  print_schedule: {
    ar: "طباعة الجدول الزمني",
    en: "Print Schedule",
  },
} as const;

export type PrintMessageKey = keyof typeof PRINT_MESSAGES;

export function tPrint(
  key: PrintMessageKey,
  locale: Locale = DEFAULT_LOCALE
): string {
  return PRINT_MESSAGES[key][locale];
}

export const TEAM_MESSAGES = {
  page_title: { ar: "الفريق والمهام", en: "Team & Tasks" },
  page_subtitle: {
    ar: "إدارة المهام، مصفوفة الصلاحيات، الهيكل الإداري، وتعيينات المشاريع التنظيمية.",
    en: "Task coordination, role governance matrix, reporting lines, and organizational project assignments.",
  },
  tab_tasks: { ar: "لوحة المهام", en: "Task Board" },
  tab_governance: { ar: "حوكمة الصلاحيات والفريق", en: "Role Governance & Org" },
  migration_pending_title: {
    ar: "ترحيل قاعدة البيانات (Phase 6A) غير مطبّق بعد",
    en: "Database migration (Phase 6A) is not applied yet",
  },
  migration_pending_desc: {
    ar: "تم تجهيز ملف الترحيل 20261229000012_team_tasks_and_kpis.sql. يرجى تطبيقه على بيئة الاختبار لتفعيل لوحة المهام والهيكل الإداري.",
    en: "Migration 20261229000012_team_tasks_and_kpis.sql is ready. Apply it to your test database to enable tasks and org structure.",
  },
  lang_toggle: { ar: "EN", en: "AR" },
  read_only_badge: { ar: "قراءة فقط", en: "Read-only" },
  admin_editable_badge: { ar: "صلاحية تعديل المدير", en: "Admin editable" },
  matrix_title: {
    ar: "مصفوفة الصلاحيات الفعلية",
    en: "Live RBAC Permission Matrix",
  },
  matrix_subtitle: {
    ar: "مُولّدة تلقائياً من تعريفات lib/permissions.ts المُطبّقة فعلياً في النظام.",
    en: "Dynamically generated from lib/permissions.ts enforced across the app.",
  },
  org_title: {
    ar: "إدارة الأدوار والهيكل الإداري",
    en: "Role & Reporting Line Management",
  },
  assignments_title: {
    ar: "تعيينات المشاريع التنظيمية",
    en: "Organizational Project Assignments",
  },
  assignments_note: {
    ar: "تنظيمية فقط — لا تغيّر سياسات RLS الحالية.",
    en: "Organizational only — does not alter existing RLS policies.",
  },
  new_task: { ar: "مهمة جديدة", en: "New Task" },
  no_tasks_title: { ar: "لا توجد مهام مطابقة", en: "No matching tasks" },
  no_tasks_desc: {
    ar: "ستظهر هنا المهام المسندة إليك أو التي أنشأتها ضمن نطاق صلاحياتك.",
    en: "Tasks assigned to or created by you will appear here.",
  },
  filter_all: { ar: "الكل", en: "All" },
  filter_assignee: { ar: "المسؤول", en: "Assignee" },
  filter_project: { ar: "المشروع", en: "Project" },
  filter_status: { ar: "الحالة", en: "Status" },
  filter_priority: { ar: "الأولوية", en: "Priority" },
  filter_overdue_only: { ar: "المتأخرة فقط", en: "Overdue only" },
  overdue_badge: { ar: "متأخرة", en: "Overdue" },
  p6_missing_warning: {
    ar: "تحذير: نشاط P6 غير موجود في الإصدار النشط",
    en: "Warning: P6 activity missing from active revision",
  },
  blocked_reason_label: { ar: "سبب التعليق", en: "Blocked reason" },
  save: { ar: "حفظ", en: "Save" },
  cancel: { ar: "إلغاء", en: "Cancel" },
  remove: { ar: "إزالة", en: "Remove" },
  reopen: { ar: "إعادة فتح", en: "Reopen" },
  edit: { ar: "تعديل", en: "Edit" },
  create: { ar: "إنشاء", en: "Create" },
  no_project: { ar: "بدون مشروع", en: "No project" },
  project_tasks_tab: { ar: "المهام", en: "Tasks" },
  back_to_project: { ar: "العودة إلى المشروع", en: "Back to project" },
} as const;

export type TeamMessageKey = keyof typeof TEAM_MESSAGES;

export function tTeam(
  key: TeamMessageKey,
  locale: Locale = DEFAULT_LOCALE
): string {
  return TEAM_MESSAGES[key][locale];
}

// ============================================================================
// Phase 8: IPC Evidence Gate, WIR/MIR Inspections & Site Delays / EOT (AR/EN)
// ============================================================================
export const FIELD_QA_MESSAGES = {
  // IPC Evidence Gate
  ipc_evidence_blocking_title: {
    ar: "لا يمكن اعتماد المستخلص بدون كشف حصر كميات",
    en: "Cannot approve IPC without a measurement sheet",
  },
  ipc_evidence_blocking_desc: {
    ar: "ارفع مرفقاً مكتمل الرفع بتصنيف «كشف حصر كميات» (measurement_sheet) لتفعيل زر الاعتماد.",
    en: "Upload a finalized attachment categorized as Measurement Sheet to enable approval.",
  },
  ipc_upload_shortcut: {
    ar: "الانتقال إلى قسم المرفقات",
    en: "Jump to Attachments",
  },

  // Inspections Register
  inspections_title: {
    ar: "سجل طلبات الفحص (WIR / MIR)",
    en: "Inspection Requests Register (WIR / MIR)",
  },
  inspections_subtitle: {
    ar: "طلبات فحص الأعمال والمواد مع إلزامية النموذج الموقع من الاستشاري وسلسلة المراجعات.",
    en: "Work and material inspection requests requiring a signed consultant form and revision history.",
  },
  new_inspection: { ar: "طلب فحص جديد", en: "New Inspection Request" },
  overdue_inspection: { ar: "متأخر عن الموعد", en: "Overdue" },
  open_comments_badge: { ar: "ملاحظات مفتوحة", en: "Open Comments" },
  comments_closed_badge: { ar: "الملاحظات مغلقة", en: "Comments Closed" },
  signed_form_required_hint: {
    ar: "يلزم إرفاق النموذج الموقع من الاستشاري (signed_consultant_form) قبل تسجيل القرار. صور الموقع لا تغني عنه.",
    en: "A signed consultant form attachment is required before recording a decision. Site photos do not satisfy this.",
  },
  no_inspections_title: {
    ar: "لا توجد طلبات فحص",
    en: "No inspection requests found",
  },
  no_inspections_desc: {
    ar: "ستظهر هنا طلبات WIR/MIR ضمن مشاريعك المسندة.",
    en: "WIR/MIR requests within your assigned projects will appear here.",
  },

  // Delays / EOT Register
  delays_title: {
    ar: "سجل التوجيهات الموقعية والتأخيرات (EOT)",
    en: "Site Instructions & Delays Register (EOT)",
  },
  delays_subtitle: {
    ar: "متابعة التوجيهات الموقعية وأحداث التأخير ومهل إشعارات FIDIC (الافتراضي 28 يوماً).",
    en: "Track site instructions, delay events, and FIDIC notice deadlines (28-day default).",
  },
  new_delay: { ar: "تسجيل حدث / توجيه", en: "New Instruction / Delay" },
  notice_overdue_badge: { ar: "تجاوز مهلة الإشعار", en: "Notice Overdue" },
  notice_due_soon_badge: { ar: "مهلة الإشعار ≤ 7 أيام", en: "Notice Due ≤ 7d" },
  sum_concurrent_disclaimer: {
    ar: "إجمالي السجلات (غير صافٍ من التأخيرات المتزامنة)",
    en: "Sum of records, not net of concurrent delays",
  },
  no_delays_title: {
    ar: "لا توجد سجلات تأخير أو توجيهات",
    en: "No delay or site instruction records found",
  },
  no_delays_desc: {
    ar: "ستظهر هنا السجلات ضمن مشاريعك المسندة.",
    en: "Records within your assigned projects will appear here.",
  },
  permission_denied_title: {
    ar: "غير مصرح بالوصول",
    en: "Access Denied",
  },
  permission_denied_desc: {
    ar: "ليس لديك صلاحية للوصول إلى هذا السجل أو المشروع.",
    en: "You do not have permission to access this record or project.",
  },
} as const;

export type FieldQaMessageKey = keyof typeof FIELD_QA_MESSAGES;

export function tFieldQa(
  key: FieldQaMessageKey,
  locale: Locale = DEFAULT_LOCALE
): string {
  return FIELD_QA_MESSAGES[key][locale];
}
