import type { Locale } from "./i18n";
import type { PurchaseOrderStatus } from "./procurement-3way";
import type { SubcontractorIpcStatus } from "./subcontracts";

export interface SubcontractorRow {
  id: string;
  name_ar: string;
  name_en: string | null;
  cr_number: string | null;
  vat_number: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  notes: string | null;
  is_active: boolean;
  classification_status?: "preferred" | "approved" | "watch" | "blacklisted";
  classification_notes?: string | null;
  classification_updated_at?: string | null;
  classification_updated_by?: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface SubcontractorContractLedgerRow {
  contract_id: string;
  project_id: string;
  project_code: string;
  project_name: string;
  contract_no: string;
  contract_status: string;
  subcontractor_id: string | null;
  subcontractor_name_ar: string | null;
  subcontractor_name_en: string | null;
  subcontractor_cr_number: string | null;
  subcontractor_vat_number: string | null;
  contract_subcontractor_name: string;
  contract_subcontractor_vat_no: string | null;
  trade_specialty: string | null;
  cutoff_date: string | null;
  opening_status: "none" | "draft" | "approved";
  original_contract_value_sar: number;
  approved_vos_sar: number;
  revised_contract_value_sar: number;
  opening_certified_gross_sar: number;
  opening_advance_paid_sar: number;
  opening_advance_recovered_sar: number;
  opening_retention_held_sar: number;
  post_cutoff_advance_paid_sar: number;
  total_advance_paid_sar: number;
  post_cutoff_advance_recovered_sar: number;
  total_advance_recovered_sar: number;
  advance_balance_sar: number;
  post_cutoff_retention_held_sar: number;
  total_retention_held_sar: number;
  total_retention_released_sar: number;
  retention_balance_sar: number;
  certified_gross_sar: number;
  certified_net_payable_sar: number;
  paid_net_payable_sar: number;
  balance_due_sar: number;
  approved_ipc_count: number;
  paid_ipc_count: number;
}

export interface SubcontractorLedgerTotals {
  original_contract_value_sar: number;
  approved_vos_sar: number;
  revised_contract_value_sar: number;
  opening_certified_gross_sar: number;
  opening_advance_paid_sar: number;
  opening_advance_recovered_sar: number;
  opening_retention_held_sar: number;
  total_advance_paid_sar: number;
  total_advance_recovered_sar: number;
  advance_balance_sar: number;
  total_retention_held_sar: number;
  total_retention_released_sar: number;
  retention_balance_sar: number;
  certified_gross_sar: number;
  certified_net_payable_sar: number;
  paid_net_payable_sar: number;
  balance_due_sar: number;
  contract_count: number;
  approved_ipc_count: number;
  paid_ipc_count: number;
}

export interface SubcontractorLedgerGroup {
  key: string;
  isLinked: boolean;
  subcontractorId: string | null;
  displayNameAr: string;
  displayNameEn: string | null;
  crNumber: string | null;
  vatNumber: string | null;
  totals: SubcontractorLedgerTotals;
  contracts: SubcontractorContractLedgerRow[];
}

function round2(n: number): number {
  if (!Number.isFinite(n) || n === 0) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeLedgerRow(
  raw: Record<string, unknown>
): SubcontractorContractLedgerRow {
  const openingStatus =
    raw.opening_status === "approved" || raw.opening_status === "draft"
      ? raw.opening_status
      : "none";

  return {
    contract_id: String(raw.contract_id ?? ""),
    project_id: String(raw.project_id ?? ""),
    project_code: String(raw.project_code ?? ""),
    project_name: String(raw.project_name ?? ""),
    contract_no: String(raw.contract_no ?? ""),
    contract_status: String(raw.contract_status ?? ""),
    subcontractor_id:
      typeof raw.subcontractor_id === "string" && raw.subcontractor_id
        ? raw.subcontractor_id
        : null,
    subcontractor_name_ar:
      typeof raw.subcontractor_name_ar === "string"
        ? raw.subcontractor_name_ar
        : null,
    subcontractor_name_en:
      typeof raw.subcontractor_name_en === "string"
        ? raw.subcontractor_name_en
        : null,
    subcontractor_cr_number:
      typeof raw.subcontractor_cr_number === "string"
        ? raw.subcontractor_cr_number
        : null,
    subcontractor_vat_number:
      typeof raw.subcontractor_vat_number === "string"
        ? raw.subcontractor_vat_number
        : null,
    contract_subcontractor_name: String(raw.contract_subcontractor_name ?? ""),
    contract_subcontractor_vat_no:
      typeof raw.contract_subcontractor_vat_no === "string"
        ? raw.contract_subcontractor_vat_no
        : null,
    trade_specialty:
      typeof raw.trade_specialty === "string" ? raw.trade_specialty : null,
    cutoff_date: typeof raw.cutoff_date === "string" ? raw.cutoff_date : null,
    opening_status: openingStatus,
    original_contract_value_sar: round2(num(raw.original_contract_value_sar)),
    approved_vos_sar: round2(num(raw.approved_vos_sar)),
    revised_contract_value_sar: round2(num(raw.revised_contract_value_sar)),
    opening_certified_gross_sar: round2(num(raw.opening_certified_gross_sar)),
    opening_advance_paid_sar: round2(num(raw.opening_advance_paid_sar)),
    opening_advance_recovered_sar: round2(num(raw.opening_advance_recovered_sar)),
    opening_retention_held_sar: round2(num(raw.opening_retention_held_sar)),
    post_cutoff_advance_paid_sar: round2(num(raw.post_cutoff_advance_paid_sar)),
    total_advance_paid_sar: round2(num(raw.total_advance_paid_sar)),
    post_cutoff_advance_recovered_sar: round2(
      num(raw.post_cutoff_advance_recovered_sar)
    ),
    total_advance_recovered_sar: round2(num(raw.total_advance_recovered_sar)),
    advance_balance_sar: round2(num(raw.advance_balance_sar)),
    post_cutoff_retention_held_sar: round2(
      num(raw.post_cutoff_retention_held_sar)
    ),
    total_retention_held_sar: round2(num(raw.total_retention_held_sar)),
    total_retention_released_sar: round2(num(raw.total_retention_released_sar)),
    retention_balance_sar: round2(num(raw.retention_balance_sar)),
    certified_gross_sar: round2(num(raw.certified_gross_sar)),
    certified_net_payable_sar: round2(num(raw.certified_net_payable_sar)),
    paid_net_payable_sar: round2(num(raw.paid_net_payable_sar)),
    balance_due_sar: round2(num(raw.balance_due_sar)),
    approved_ipc_count: Math.trunc(num(raw.approved_ipc_count)),
    paid_ipc_count: Math.trunc(num(raw.paid_ipc_count)),
  };
}

export function sumLedgerTotals(
  rows: ReadonlyArray<SubcontractorContractLedgerRow>
): SubcontractorLedgerTotals {
  const acc: SubcontractorLedgerTotals = {
    original_contract_value_sar: 0,
    approved_vos_sar: 0,
    revised_contract_value_sar: 0,
    opening_certified_gross_sar: 0,
    opening_advance_paid_sar: 0,
    opening_advance_recovered_sar: 0,
    opening_retention_held_sar: 0,
    total_advance_paid_sar: 0,
    total_advance_recovered_sar: 0,
    advance_balance_sar: 0,
    total_retention_held_sar: 0,
    total_retention_released_sar: 0,
    retention_balance_sar: 0,
    certified_gross_sar: 0,
    certified_net_payable_sar: 0,
    paid_net_payable_sar: 0,
    balance_due_sar: 0,
    contract_count: rows.length,
    approved_ipc_count: 0,
    paid_ipc_count: 0,
  };

  for (const r of rows) {
    acc.original_contract_value_sar = round2(
      acc.original_contract_value_sar + r.original_contract_value_sar
    );
    acc.approved_vos_sar = round2(acc.approved_vos_sar + r.approved_vos_sar);
    acc.revised_contract_value_sar = round2(
      acc.revised_contract_value_sar + r.revised_contract_value_sar
    );
    acc.opening_certified_gross_sar = round2(
      acc.opening_certified_gross_sar + r.opening_certified_gross_sar
    );
    acc.opening_advance_paid_sar = round2(
      acc.opening_advance_paid_sar + r.opening_advance_paid_sar
    );
    acc.opening_advance_recovered_sar = round2(
      acc.opening_advance_recovered_sar + r.opening_advance_recovered_sar
    );
    acc.opening_retention_held_sar = round2(
      acc.opening_retention_held_sar + r.opening_retention_held_sar
    );
    acc.total_advance_paid_sar = round2(
      acc.total_advance_paid_sar + r.total_advance_paid_sar
    );
    acc.total_advance_recovered_sar = round2(
      acc.total_advance_recovered_sar + r.total_advance_recovered_sar
    );
    acc.advance_balance_sar = round2(
      acc.advance_balance_sar + r.advance_balance_sar
    );
    acc.total_retention_held_sar = round2(
      acc.total_retention_held_sar + r.total_retention_held_sar
    );
    acc.total_retention_released_sar = round2(
      acc.total_retention_released_sar + r.total_retention_released_sar
    );
    acc.retention_balance_sar = round2(
      acc.retention_balance_sar + r.retention_balance_sar
    );
    acc.certified_gross_sar = round2(
      acc.certified_gross_sar + r.certified_gross_sar
    );
    acc.certified_net_payable_sar = round2(
      acc.certified_net_payable_sar + r.certified_net_payable_sar
    );
    acc.paid_net_payable_sar = round2(
      acc.paid_net_payable_sar + r.paid_net_payable_sar
    );
    acc.balance_due_sar = round2(acc.balance_due_sar + r.balance_due_sar);
    acc.approved_ipc_count += r.approved_ipc_count;
    acc.paid_ipc_count += r.paid_ipc_count;
  }

  return acc;
}

/**
 * Groups ledger rows per spec:
 * - Linked contracts (`subcontractor_id !== null`) are grouped by `subcontractor_id`
 *   with a per-contract breakdown.
 * - Unlinked contracts (`subcontractor_id === null`) are NEVER auto-matched by name;
 *   each is returned as its own standalone per-contract group.
 */
export function buildSubcontractorLedgerGroups(
  rows: ReadonlyArray<SubcontractorContractLedgerRow>
): SubcontractorLedgerGroup[] {
  const linkedMap = new Map<string, SubcontractorContractLedgerRow[]>();
  const unlinkedGroups: SubcontractorLedgerGroup[] = [];

  for (const row of rows) {
    if (row.subcontractor_id) {
      const list = linkedMap.get(row.subcontractor_id) ?? [];
      list.push(row);
      linkedMap.set(row.subcontractor_id, list);
    } else {
      unlinkedGroups.push({
        key: `unlinked:${row.contract_id}`,
        isLinked: false,
        subcontractorId: null,
        displayNameAr: row.contract_subcontractor_name,
        displayNameEn: null,
        crNumber: null,
        vatNumber: row.contract_subcontractor_vat_no,
        totals: sumLedgerTotals([row]),
        contracts: [row],
      });
    }
  }

  const linkedGroups: SubcontractorLedgerGroup[] = [];
  for (const [subId, contracts] of linkedMap.entries()) {
    const first = contracts[0];
    linkedGroups.push({
      key: `sub:${subId}`,
      isLinked: true,
      subcontractorId: subId,
      displayNameAr:
        first.subcontractor_name_ar ?? first.contract_subcontractor_name,
      displayNameEn: first.subcontractor_name_en,
      crNumber: first.subcontractor_cr_number,
      vatNumber:
        first.subcontractor_vat_number ?? first.contract_subcontractor_vat_no,
      totals: sumLedgerTotals(contracts),
      contracts,
    });
  }

  linkedGroups.sort((a, b) => a.displayNameAr.localeCompare(b.displayNameAr, "ar"));
  unlinkedGroups.sort((a, b) => a.displayNameAr.localeCompare(b.displayNameAr, "ar"));

  return [...linkedGroups, ...unlinkedGroups];
}

const APPROVED_PO_STATUSES: ReadonlySet<PurchaseOrderStatus> = new Set([
  "issued",
  "partially_received",
  "received",
  "closed",
]);

/**
 * Returns a visible DRAFT watermark label for non-approved Purchase Orders,
 * or null for approved/issued POs.
 */
export function getPurchaseOrderPrintWatermark(
  status: PurchaseOrderStatus,
  locale: Locale = "ar"
): string | null {
  if (APPROVED_PO_STATUSES.has(status)) {
    return null;
  }
  return locale === "en" ? "DRAFT" : "مسودة — DRAFT";
}

const APPROVED_SC_IPC_STATUSES: ReadonlySet<SubcontractorIpcStatus> = new Set([
  "approved",
  "paid",
]);

/**
 * Returns a visible DRAFT watermark label for non-approved Subcontractor IPCs,
 * or null for approved/paid IPCs.
 */
export function getSubcontractIpcPrintWatermark(
  status: SubcontractorIpcStatus,
  locale: Locale = "ar"
): string | null {
  if (APPROVED_SC_IPC_STATUSES.has(status)) {
    return null;
  }
  return locale === "en" ? "DRAFT" : "مسودة — DRAFT";
}
