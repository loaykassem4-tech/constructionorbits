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
