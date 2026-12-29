"use server";

import { requirePermission } from "@/lib/auth";
import type {
  ExpenseVatMode,
  FieldExpenseSubCategory,
  PaymentSource,
} from "@/lib/custodies";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface ImportBatchStartResult {
  ok: boolean;
  batchId?: string;
  error?: string;
}

export interface ImportItemExecutionResult {
  status: "succeeded" | "skipped_duplicate" | "failed";
  idempotencyKey: string;
  targetTable?: string;
  targetId?: string;
  error?: string;
}

function assertAllowedRole(role: string): void {
  if (role !== "admin" && role !== "pm" && role !== "finance") {
    throw new Error("FORBIDDEN: غير مصرح لك باستيراد حسابات الموقع");
  }
}

export async function beginSiteImportBatchAction(input: {
  projectId: string;
  fileName: string;
  fileSha256: string;
  totalRows: number;
}): Promise<ImportBatchStartResult> {
  const user = await requirePermission("custodies:write");
  assertAllowedRole(user.role);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("begin_site_import_batch", {
    p_project_id: input.projectId,
    p_file_name: input.fileName,
    p_file_sha256: input.fileSha256,
    p_total_rows: input.totalRows,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? "تعذر بدء دفعة الاستيراد" };
  }

  return { ok: true, batchId: String((data as { id?: string }).id ?? "") };
}

export async function executeSiteImportExpenseAction(input: {
  batchId: string;
  sheetName: string;
  rowRef: string;
  idempotencyKey: string;
  projectId: string;
  costDate: string;
  subCategory: FieldExpenseSubCategory;
  amount: number;
  vatMode: ExpenseVatMode;
  vatPct: number;
  paymentSource: PaymentSource;
  custodyHolderId: string | null;
  description: string;
}): Promise<ImportItemExecutionResult> {
  const user = await requirePermission("custodies:write");
  assertAllowedRole(user.role);
  const supabase = await createSupabaseServerClient();

  // 1) Atomic claim BEFORE executing target RPC
  const { data: claim, error: claimErr } = await supabase.rpc(
    "claim_site_import_row",
    {
      p_batch_id: input.batchId,
      p_sheet_name: input.sheetName,
      p_row_ref: input.rowRef,
      p_row_kind: "field_expense",
      p_idempotency_key: input.idempotencyKey,
      p_payload: {
        amount: input.amount,
        subCategory: input.subCategory,
        costDate: input.costDate,
      },
    }
  );

  if (claimErr || !claim) {
    return {
      status: "failed",
      idempotencyKey: input.idempotencyKey,
      error: claimErr?.message ?? "claim_failed",
    };
  }

  const claimObj = claim as { claimed?: boolean; row_id?: string };
  if (!claimObj.claimed) {
    return {
      status: "skipped_duplicate",
      idempotencyKey: input.idempotencyKey,
    };
  }

  // 2) Execute existing record_field_expense RPC
  const { data: res, error: rpcErr } = await supabase.rpc(
    "record_field_expense",
    {
      p_project_id: input.projectId,
      p_cost_date: input.costDate,
      p_expense_sub_category: input.subCategory,
      p_amount_input: input.amount,
      p_vat_mode: input.vatMode,
      p_vat_pct: input.vatMode === "exempt" ? 0 : input.vatPct,
      p_payment_source: input.paymentSource,
      p_custody_holder_id:
        input.paymentSource === "employee_custody"
          ? input.custodyHolderId
          : null,
      p_description: input.description,
    }
  );

  if (rpcErr) {
    await supabase.rpc("complete_site_import_row", {
      p_row_id: claimObj.row_id,
      p_status: "failed",
      p_error_message: rpcErr.message,
    });
    return {
      status: "failed",
      idempotencyKey: input.idempotencyKey,
      error: rpcErr.message,
    };
  }

  const targetId = (res as { actual_cost_id?: string } | null)?.actual_cost_id;
  await supabase.rpc("complete_site_import_row", {
    p_row_id: claimObj.row_id,
    p_status: "succeeded",
    p_target_table: "actual_costs",
    p_target_id: targetId ?? null,
  });

  return {
    status: "succeeded",
    idempotencyKey: input.idempotencyKey,
    targetTable: "actual_costs",
    targetId,
  };
}

export async function executeSiteImportCustodyTxAction(input: {
  batchId: string;
  sheetName: string;
  rowRef: string;
  idempotencyKey: string;
  rowKind: "custody_advance" | "custody_settlement";
  projectId: string;
  custodyHolderId: string;
  txType: "advance_issued" | "return_to_company" | "reimbursement" | "worker_advance";
  amount: number;
  txDate: string;
  reference: string;
}): Promise<ImportItemExecutionResult> {
  const user = await requirePermission("custodies:write");
  assertAllowedRole(user.role);
  const supabase = await createSupabaseServerClient();

  const { data: claim, error: claimErr } = await supabase.rpc(
    "claim_site_import_row",
    {
      p_batch_id: input.batchId,
      p_sheet_name: input.sheetName,
      p_row_ref: input.rowRef,
      p_row_kind: input.rowKind,
      p_idempotency_key: input.idempotencyKey,
      p_payload: {
        txType: input.txType,
        amount: input.amount,
        txDate: input.txDate,
      },
    }
  );

  if (claimErr || !claim) {
    return {
      status: "failed",
      idempotencyKey: input.idempotencyKey,
      error: claimErr?.message ?? "claim_failed",
    };
  }

  const claimObj = claim as { claimed?: boolean; row_id?: string };
  if (!claimObj.claimed) {
    return {
      status: "skipped_duplicate",
      idempotencyKey: input.idempotencyKey,
    };
  }

  const { data: res, error: rpcErr } = await supabase.rpc("issue_custody_tx", {
    p_custody_holder_id: input.custodyHolderId,
    p_tx_type: input.txType,
    p_amount: input.amount,
    p_tx_date: input.txDate,
    p_project_id: input.projectId,
    p_reference_no: input.reference || null,
  });

  if (rpcErr) {
    await supabase.rpc("complete_site_import_row", {
      p_row_id: claimObj.row_id,
      p_status: "failed",
      p_error_message: rpcErr.message,
    });
    return {
      status: "failed",
      idempotencyKey: input.idempotencyKey,
      error: rpcErr.message,
    };
  }

  const targetId = (res as { id?: string } | null)?.id;
  await supabase.rpc("complete_site_import_row", {
    p_row_id: claimObj.row_id,
    p_status: "succeeded",
    p_target_table: "custody_ledger",
    p_target_id: targetId ?? null,
  });

  return {
    status: "succeeded",
    idempotencyKey: input.idempotencyKey,
    targetTable: "custody_ledger",
    targetId,
  };
}

/**
 * Always creates imported payroll sheets as DRAFT only (never auto-approved).
 */
export async function executeSiteImportPayrollSheetAction(input: {
  batchId: string;
  sheetName: string;
  idempotencyKey: string;
  sheetNumber: string;
  projectId: string;
  periodStart: string;
  periodEnd: string;
  lines: Array<{
    worker_id: string;
    days_worked: number;
    daily_rate_snapshot: number;
    overtime_amount: number;
    deduction_amount: number;
    advance_amount: number;
    attendance_days: Record<string, number>;
    notes?: string;
  }>;
}): Promise<ImportItemExecutionResult> {
  const user = await requirePermission("workforce:write");
  assertAllowedRole(user.role);
  const supabase = await createSupabaseServerClient();

  const { data: claim, error: claimErr } = await supabase.rpc(
    "claim_site_import_row",
    {
      p_batch_id: input.batchId,
      p_sheet_name: input.sheetName,
      p_row_ref: "SHEET",
      p_row_kind: "payroll_sheet",
      p_idempotency_key: input.idempotencyKey,
      p_payload: {
        sheetNumber: input.sheetNumber,
        lineCount: input.lines.length,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
      },
    }
  );

  if (claimErr || !claim) {
    return {
      status: "failed",
      idempotencyKey: input.idempotencyKey,
      error: claimErr?.message ?? "claim_failed",
    };
  }

  const claimObj = claim as { claimed?: boolean; row_id?: string };
  if (!claimObj.claimed) {
    return {
      status: "skipped_duplicate",
      idempotencyKey: input.idempotencyKey,
    };
  }

  const { data: res, error: rpcErr } = await supabase.rpc(
    "create_or_update_payroll_sheet",
    {
      p_sheet_number: input.sheetNumber,
      p_sheet_type: "temporary_weekly",
      p_period_start: input.periodStart,
      p_period_end: input.periodEnd,
      p_lines: input.lines,
      p_project_id: input.projectId,
      p_notes: `Imported draft from ${input.sheetName}`,
    }
  );

  if (rpcErr) {
    await supabase.rpc("complete_site_import_row", {
      p_row_id: claimObj.row_id,
      p_status: "failed",
      p_error_message: rpcErr.message,
    });
    return {
      status: "failed",
      idempotencyKey: input.idempotencyKey,
      error: rpcErr.message,
    };
  }

  const targetId = (res as { id?: string } | null)?.id;
  await supabase.rpc("complete_site_import_row", {
    p_row_id: claimObj.row_id,
    p_status: "succeeded",
    p_target_table: "payroll_sheets",
    p_target_id: targetId ?? null,
  });

  return {
    status: "succeeded",
    idempotencyKey: input.idempotencyKey,
    targetTable: "payroll_sheets",
    targetId,
  };
}

export async function finalizeSiteImportBatchAction(input: {
  batchId: string;
  succeededCount: number;
  skippedDuplicatesCount: number;
  failedCount: number;
  summary: Record<string, unknown>;
}): Promise<{ ok: boolean; error?: string }> {
  const user = await requirePermission("custodies:write");
  assertAllowedRole(user.role);
  const supabase = await createSupabaseServerClient();

  const { error } = await supabase.rpc("finalize_site_import_batch", {
    p_batch_id: input.batchId,
    p_succeeded_count: input.succeededCount,
    p_skipped_duplicates_count: input.skippedDuplicatesCount,
    p_failed_count: input.failedCount,
    p_summary: input.summary,
  });

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
