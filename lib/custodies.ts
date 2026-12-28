import { roundHalfUp2 } from "./financial-calculations";

export type PaymentSource = "company_account" | "employee_custody";
export type FieldExpenseSubCategory =
  | "purchases"
  | "transport"
  | "fuel"
  | "housing"
  | "other";
export type ExpenseVatMode = "inclusive" | "exclusive" | "exempt";

export const EXPENSE_SUB_CATEGORY_LABELS_AR: Record<
  FieldExpenseSubCategory,
  string
> = {
  purchases: "مشتريات",
  transport: "تنقلات",
  fuel: "محروقات",
  housing: "سكن",
  other: "أخرى",
};

export const VAT_MODE_LABELS_AR: Record<ExpenseVatMode, string> = {
  exempt: "معفى / بدون ضريبة (0%)",
  inclusive: "شامل الضريبة",
  exclusive: "غير شامل (تُضاف الضريبة)",
};

export interface ExpenseVatCalculation {
  vatMode: ExpenseVatMode;
  vatPct: number;
  netAmount: number; // actual_costs.amount (صافي قبل الضريبة)
  vatAmount: number;
  grossAmount: number; // المخصوم من رصيد العهدة (حركة الكاش)
}

/**
 * Computes field expense VAT per approved Phase 3 rule:
 *  - exempt: vatPct = 0, vatAmount = 0, netAmount = grossAmount = amountInput
 *  - inclusive: grossAmount = amountInput, netAmount = round(gross / (1 + pct/100), 2), vatAmount = gross - net
 *  - exclusive: netAmount = amountInput, vatAmount = round(net * pct/100, 2), grossAmount = net + vat
 *
 * actual_costs.amount ALWAYS stores netAmount.
 * custody_ledger.amount ALWAYS deducts grossAmount.
 */
export function calculateFieldExpenseVat(
  amountInput: number,
  vatMode: ExpenseVatMode,
  vatPctInput?: number
): ExpenseVatCalculation {
  if (!Number.isFinite(amountInput) || amountInput <= 0) {
    throw new Error("amountInput must be > 0");
  }

  const amt = roundHalfUp2(amountInput);

  if (vatMode === "exempt") {
    return {
      vatMode,
      vatPct: 0,
      netAmount: amt,
      vatAmount: 0,
      grossAmount: amt,
    };
  }

  const vatPct = vatPctInput ?? 15;
  if (!Number.isFinite(vatPct) || vatPct < 0 || vatPct > 100) {
    throw new Error("vatPct must be between 0 and 100");
  }

  if (vatMode === "inclusive") {
    const grossAmount = amt;
    const netAmount = roundHalfUp2(grossAmount / (1 + vatPct / 100));
    const vatAmount = roundHalfUp2(grossAmount - netAmount);
    return {
      vatMode,
      vatPct,
      netAmount,
      vatAmount,
      grossAmount,
    };
  }

  const netAmount = amt;
  const vatAmount = roundHalfUp2(netAmount * (vatPct / 100));
  const grossAmount = roundHalfUp2(netAmount + vatAmount);
  return {
    vatMode,
    vatPct,
    netAmount,
    vatAmount,
    grossAmount,
  };
}

export interface CustodyBalanceSummary {
  totalIssued: number;
  totalSpentAndSettled: number;
  totalReturned: number;
  totalReimbursed: number;
  currentBalance: number;
  isNegativeBalance: boolean; // true = «مستحق للمشرف (رصيد سالب للتعويض)»
}

/**
 * Computes real-time custody balance from append-only ledger rows.
 * Option A approved: allows negative balance clearly flagged as due to holder.
 */
export function computeCustodyBalance(
  entries: ReadonlyArray<{
    txType: string;
    direction: "in" | "out";
    amount: number;
  }>
): CustodyBalanceSummary {
  let totalIssued = 0;
  let totalSpentAndSettled = 0;
  let totalReturned = 0;
  let totalReimbursed = 0;
  let balance = 0;

  for (const e of entries) {
    if (e.direction === "in") {
      balance += e.amount;
      if (e.txType === "advance_issued") totalIssued += e.amount;
      if (e.txType === "reimbursement") totalReimbursed += e.amount;
    } else {
      balance -= e.amount;
      if (
        e.txType === "field_expense" ||
        e.txType === "payroll_settlement" ||
        e.txType === "worker_advance"
      ) {
        totalSpentAndSettled += e.amount;
      }
      if (e.txType === "return_to_company") totalReturned += e.amount;
    }
  }

  const currentBalance = roundHalfUp2(balance);
  return {
    totalIssued: roundHalfUp2(totalIssued),
    totalSpentAndSettled: roundHalfUp2(totalSpentAndSettled),
    totalReturned: roundHalfUp2(totalReturned),
    totalReimbursed: roundHalfUp2(totalReimbursed),
    currentBalance,
    isNegativeBalance: currentBalance < 0,
  };
}

export function willExceedCustodyBalance(
  currentBalance: number,
  cashOutAmount: number
): boolean {
  return roundHalfUp2(currentBalance - cashOutAmount) < 0;
}
