/**
 * Shared mapper for PostgreSQL / Supabase RPC error messages into clean Arabic UI copy.
 *
 * Our Core Backend Engine RPCs raise structured messages in the form:
 *   "ERROR_CODE: رسالة عربية واضحة"
 * This helper extracts the Arabic detail when present, and maps common PostgreSQL
 * constraint/permission errors to safe Arabic fallbacks without leaking internals.
 */

const KNOWN_STRUCTURED_CODES = new Set([
  // Auth & RBAC
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "FORBIDDEN_ADVANCE",
  "SELF_APPROVAL_FORBIDDEN",
  "CROSS_PROJECT_FORBIDDEN",
  "FORBIDDEN_DIRECT_VO_APPROVAL",
  // Common validation
  "NOT_FOUND",
  "PROJECT_NOT_FOUND",
  "CLIENT_NOT_FOUND",
  "RATE_NOT_FOUND",
  "MATERIAL_PRICE_NOT_FOUND",
  "INVALID_PROJECT_INPUT",
  "INVALID_PROJECT_ID",
  "INVALID_DATES",
  "INVALID_ADVANCE_AMOUNT",
  "CLIENT_XOR_VIOLATION",
  "CLIENT_REQUIRED",
  "DUPLICATE_CLIENT_VAT",
  "DUPLICATE_CLIENT_CR",
  // Costing & Catalog
  "INVALID_CATALOG_INPUT",
  "INVALID_UNIT_PRICE",
  "INVALID_BOQ_ITEM_ID",
  "STALE_BOQ_VERSION",
  "INVALID_COST",
  "INVALID_PERCENTAGE",
  "INVALID_PRODUCTIVITY_RATE",
  "REASON_REQUIRED",
  "INVALID_MATERIAL_LINK",
  "IMMUTABLE_CATALOG",
  "IMMUTABLE_CATALOG_PRICE",
  // Change Orders & IPCs
  "INVALID_CHANGE_ORDER_ID",
  "INVALID_STATUS",
  "INVALID_QTY",
  "OMISSION_BELOW_BILLED",
  "MISSING_ITEM_CODE",
  "INVALID_VO_LINE",
  "IMMUTABLE_APPROVED_VO",
  "INVALID_CERTIFICATE_TYPE",
  "INVALID_PERIOD",
  "INVALID_DEDUCTION",
  "EMPTY_IPC_LINES",
  "OPEN_IPC_EXISTS",
  "NO_BOQ_FOUND",
  "INVALID_IPC_LINE",
  "DUPLICATE_IPC_LINE",
  "INVALID_BOQ_ITEM",
  "OVER_BILLING",
  "NEGATIVE_TAXABLE_AMOUNT",
  "NEGATIVE_NET_PAYABLE",
  "ADVANCE_CAP_EXCEEDED",
  "INVALID_IPC_ID",
  "INVALID_IPC_TRANSITION",
  "IMMUTABLE_IPC",
  "IMMUTABLE_PAID_IPC",
  "IMMUTABLE_APPROVED_IPC",
  "IMMUTABLE_IPC_LINES",
  // Activities & Procurement
  "INVALID_ACTIVITY_INPUT",
  "INVALID_PLANNED_QTY",
  "UNIT_MISMATCH",
  "INVALID_PROCUREMENT_INPUT",
  "INVALID_LEAD_TIME",
  "DELIVERY_STATUS_MISMATCH",
  "FUTURE_DELIVERY_DATE",
  "INVALID_APPROVAL_DATE",
  "INVALID_ACTIVITY_PROJECT",
  // Change Orders lifecycle & Actual Costs (000005)
  "INVALID_CO_NUMBER",
  "INVALID_CO_DESCRIPTION",
  "INVALID_SCHEDULE_IMPACT",
  "INVALID_SUBMIT_FLAG",
  "DUPLICATE_CO_NUMBER",
  "PROJECT_NOT_WRITABLE",
  "INVALID_REASON",
  "INVALID_AMOUNT",
  "INVALID_COST_DATE",
  "INVALID_CATEGORY",
  "INVALID_BOOL_FLAG",
  "INVALID_DESCRIPTION",
  "INVALID_REFERENCE_NO",
  "IDEMPOTENCY_CONFLICT",
  "DUPLICATE_REFERENCE_NO",
  "DUPLICATE_RECORD",
  // Sub-projects hierarchy (000007)
  "SELF_PARENT_FORBIDDEN",
  "PARENT_PROJECT_NOT_FOUND",
  "SUBPROJECT_DEPTH_EXCEEDED",
  "PARENT_HAS_SUBPROJECTS",
  // Workforce & Payroll (000008)
  "INVALID_WORKER_INPUT",
  "INVALID_WORKER_TYPE",
  "INVALID_BREAKDOWN",
  "INVALID_RATE",
  "INVALID_SALARY",
  "INVALID_LOADING_PARAMS",
  "INVALID_SHEET_NUMBER",
  "INVALID_SHEET_TYPE",
  "PROJECT_REQUIRED",
  "EMPTY_PAYROLL_LINES",
  "IMMUTABLE_PAYROLL_SHEET",
  "IMMUTABLE_PAYROLL_LINES",
  "WORKER_NOT_FOUND",
  "INVALID_LINE_VALUES",
  "INVALID_GROSS_EARNED",
  "INVALID_SHEET_ID",
  // Primavera P6 XER Importer (000010)
  "INVALID_P6_BATCH",
  "INVALID_SHA256",
  "INVALID_ENCODING",
  "INVALID_WARNINGS",
  "P6_IMPORT_IN_PROGRESS",
  "IMMUTABLE_P6_BATCH",
  "P6_LIMIT_WBS",
  "P6_LIMIT_TASKS",
  "P6_LIMIT_PREDS",
  "EMPTY_P6_BATCH",
  // Custodies & Field Expenses (000009)
  "INVALID_HOLDER_INPUT",
  "INVALID_HOLDER_ID",
  "INVALID_TX_TYPE",
  "INVALID_VAT_MODE",
  "INVALID_VAT_PCT",
  "INVALID_PAYMENT_SOURCE",
  "CUSTODY_HOLDER_REQUIRED",
  "OVERPAYMENT",
  "IMMUTABLE_CUSTODY_LEDGER",
  // Phase 8: IPC Evidence Gate, WIR/MIR Inspections, Site Delays / EOT (000014)
  "IPC_EVIDENCE_REQUIRED",
  "SIGNED_FORM_REQUIRED",
  "INVALID_TRANSITION",
  "NOT_ASSIGNED",
  "PROJECT_MISMATCH",
  "STALE_STATE",
  "RESUBMISSION_EXISTS",
  "INVALID_REQUEST_TYPE",
  "INVALID_TITLE",
  "INVALID_LOCATION",
  "INVALID_DISCIPLINE",
  "INVALID_INSPECTED_DATE",
  "CONSULTANT_NAME_REQUIRED",
  "REMARKS_REQUIRED",
  "INVALID_RECORD_TYPE",
  "INVALID_CAUSE_CATEGORY",
  "INVALID_NOTICE_PERIOD",
  "INVALID_EOT_DAYS",
  "INVALID_DOC_REF_KEY",
  "INVALID_ID",
  // Phase 9A: 3-Way Matching (PO -> GRN -> Supplier Invoice) (000015)
  "INVALID_SUPPLIER_NAME",
  "INVALID_SUPPLIER_VAT",
  "EMPTY_PO_LINES",
  "INVALID_COST_CATEGORY",
  "INVALID_PO_LINE",
  "INVALID_PO_ID",
  "PO_NOT_DRAFT",
  "PO_HAS_CONFIRMED_GRNS",
  "INVALID_ACTION",
  "INVALID_GRN_INPUT",
  "EMPTY_GRN_LINES",
  "PO_NOT_RECEIVABLE",
  "INVALID_GRN_LINE",
  "REJECTION_REASON_REQUIRED",
  "DUPLICATE_PO_LINE",
  "PO_LINE_MISMATCH",
  "OVER_DELIVERY_BLOCKED",
  "GRN_NOT_DRAFT",
  "GRN_EVIDENCE_REQUIRED",
  "GRN_CANCEL_BELOW_INVOICED",
  "INVALID_INVOICE_INPUT",
  "EMPTY_INVOICE_LINES",
  "PO_NOT_INVOICEABLE",
  "DUPLICATE_SUPPLIER_INVOICE",
  "INVALID_INVOICE_LINE",
  "INVOICE_NOT_DRAFT",
  "SELF_OVERRIDE_FORBIDDEN",
  "NO_VARIANCE_TO_OVERRIDE",
  "ADMIN_ONLY_QTY_OVERRIDE",
  "INVOICE_EVIDENCE_REQUIRED",
  "MATCH_VARIANCE_BLOCKED",
  "MANUAL_DUPLICATE_SUSPECTED",
  "PAYMENT_REF_REQUIRED",
  "CANNOT_VOID_PAID_INVOICE",
  // Phase 9B: Subcontractor Contracts, Variations & IPCs (000016)
  "INVALID_CONTRACT_INPUT",
  "VAT_REQUIRES_REGISTRATION",
  "EMPTY_CONTRACT_LINES",
  "INVALID_CONTRACT_LINE",
  "CONTRACT_NOT_ACTIVE",
  "OPENING_BALANCE_LOCKED",
  "INVALID_CUTOFF_DATE",
  "INVALID_OPENING_ADVANCE",
  "CONTRACT_QTY_EXCEEDED",
  "CONTRACT_VALUE_EXCEEDED",
  "INVALID_ADVANCE_INPUT",
  "EMPTY_SVO_LINES",
  "INVALID_QTY_DELTA",
  "INVALID_SVO_LINE",
  "SVO_EVIDENCE_REQUIRED",
  "OMISSION_BELOW_CERTIFIED",
  "CUMULATIVE_BELOW_PREVIOUS",
  "NEGATIVE_VAT_BASE",
  "NEGATIVE_COST_POSTED",
  "PERIOD_BEFORE_CUTOFF",
  "BOQ_LINE_NOT_IN_LATEST_VERSION",
  "COST_POST_SUM_MISMATCH",
  "PAYMENT_INFO_REQUIRED",
  "TAX_INVOICE_REQUIRED",
  "CANNOT_VOID_PAID_IPC",
  "NOT_LATEST_IPC",
  "RETENTION_ALREADY_RELEASED",
  "INVALID_RETENTION_RELEASE",
  "RETENTION_EXCEEDS_HELD",
  // Phase 1A: Subcontract draft update/delete & master link (000026)
  "CONTRACT_NOT_DRAFT",
  "CONTRACT_HAS_IPCS",
  "CONTRACT_HAS_ADVANCES",
  "CONTRACT_HAS_VARIATIONS",
  "CONTRACT_HAS_RETENTION_RELEASES",
  "CONTRACT_HAS_GUARANTEES",
  "SUBCONTRACTOR_NOT_FOUND",
  "SUBCONTRACTOR_INACTIVE",
  // Phase 1B: Subcontractor classification, evaluation & quotes (000027)
  "SUBCONTRACTOR_BLACKLISTED",
  "INVALID_SUBCONTRACTOR_ID",
  "INVALID_CLASSIFICATION_STATUS",
  "INVALID_EVALUATION_INPUT",
  "INVALID_EVALUATION_SCORE",
  "EVALUATION_NOT_DRAFT",
  "INVALID_QUOTE_INPUT",
  "QUOTE_ARCHIVED",
  // Phase 9C: Bank Guarantees & Insurance (000017, 000018)
  "COMPANY_LEVEL_INSURANCE_ONLY",
  "INVALID_SUBCONTRACT_LINK",
  "REPLACES_NOT_FOUND",
  "REPLACE_MISMATCH",
  "DUPLICATE_GUARANTEE_REF",
  "INVALID_EXPIRY_DATE",
  "INVALID_CLAIM_AMOUNT",
  "CLAIM_EXCEEDS_AMOUNT",
  "IMMUTABLE_HISTORY",
  "ENTITY_LOCKED",
  "ENTITY_ADD_ONLY",
]);

const DEFAULT_FALLBACK_AR =
  "تعذر إتمام العملية حالياً. يرجى مراجعة البيانات والمحاولة مرة أخرى.";

export function mapRpcErrorToArabic(
  error: { message?: string; code?: string } | string | null | undefined,
  fallback: string = DEFAULT_FALLBACK_AR
): string {
  const rawMessage =
    typeof error === "string" ? error : (error?.message ?? "");
  const pgCode = typeof error === "object" && error ? error.code : undefined;
  const trimmed = rawMessage.trim();

  if (trimmed) {
    const structuredMatch = /^([A-Z0-9_]+):\s*(.+)$/.exec(trimmed);
    if (structuredMatch) {
      const [, code, detail] = structuredMatch;
      if (KNOWN_STRUCTURED_CODES.has(code) && detail.trim().length > 0) {
        return detail.trim();
      }
    }

    if (
      trimmed.includes("projects_project_code_key") ||
      (pgCode === "23505" && trimmed.includes("project_code"))
    ) {
      return "كود المشروع مستخدم بالفعل لمشروع آخر. يرجى اختيار كود مختلف.";
    }

    if (trimmed.includes("uq_ipc_one_open_per_project")) {
      return "يوجد مستخلص مفتوح (مسودة أو مقدم) لهذا المشروع بالفعل.";
    }

    if (trimmed.includes("chk_co_creator_not_approver")) {
      return "لا يمكن لمنشئ أمر التغيير اعتماده (يجب أن يعتمد من مستخدم آخر).";
    }

    if (trimmed.includes("Could not find the function public.")) {
      return "الإجراء المطلوب غير مفعّل في قاعدة البيانات حالياً.";
    }

    if (pgCode === "42501" || trimmed.toLowerCase().includes("permission denied")) {
      return "غير مصرح لك بتنفيذ هذا الإجراء.";
    }

    if (pgCode === "23505") {
      return "توجد بيانات مكررة تتعارض مع سجل موجود بالفعل.";
    }

    if (pgCode === "23503") {
      return "المرجع المحدد غير موجود أو مرتبط بسجلات أخرى.";
    }

    if (pgCode === "23514") {
      return "القيم المدخلة لا تستوفي شروط التحقق المطلوبة.";
    }
  }

  return fallback;
}
