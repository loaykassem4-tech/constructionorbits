"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Loader2,
  Plus,
  Printer,
  Receipt,
  Wallet,
} from "lucide-react";
import {
  issueCustodyTxAction,
  recordFieldExpenseAction,
  recordPayrollPaymentAction,
  upsertCustodyHolderAction,
} from "@/app/(dashboard)/custodies/actions";
import {
  calculateFieldExpenseVat,
  EXPENSE_SUB_CATEGORY_LABELS_AR,
  VAT_MODE_LABELS_AR,
  willExceedCustodyBalance,
  type ExpenseVatMode,
  type FieldExpenseSubCategory,
  type PaymentSource,
} from "@/lib/custodies";
import { ExportButtons } from "@/components/ExportButtons";
import { useLanguage } from "@/components/LanguageProvider";
import {
  getCustodyHolderExportColumns,
  getCustodyLedgerExportColumns,
} from "@/lib/export-schemas";
import {
  asWorkbookSheet,
  downloadCsv,
  downloadXlsx,
} from "@/lib/export-tabular";
import { formatRiyadhDate, formatSAR } from "@/lib/format";
import { tExport } from "@/lib/i18n";
import type {
  CustodyHolderBalanceRow,
  CustodyLedgerRow,
  PayrollSheetRow,
  ProjectOption,
} from "@/lib/types";

const TX_TYPE_LABELS_AR: Record<CustodyLedgerRow["tx_type"], string> = {
  advance_issued: "صرف عهدة",
  field_expense: "مصروف ميداني",
  payroll_settlement: "سداد كشف أجور (كاش)",
  worker_advance: "صرف سلفة عامل",
  return_to_company: "رد فائض للشركة",
  reimbursement: "تعويض للمشرف",
  reversal: "قيد عكسي",
};

export function CustodiesClient({
  holders,
  ledger,
  approvedSheets,
  projects,
  canWrite,
}: {
  holders: CustodyHolderBalanceRow[];
  ledger: CustodyLedgerRow[];
  approvedSheets: PayrollSheetRow[];
  projects: ProjectOption[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();
  const [activeForm, setActiveForm] = useState<
    "none" | "holder" | "advance" | "expense" | "payroll"
  >("none");
  const [notice, setNotice] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // Holder form
  const [holderCode, setHolderCode] = useState("");
  const [holderName, setHolderName] = useState("");
  const [holderTitle, setHolderTitle] = useState("");
  const [holderPhone, setHolderPhone] = useState("");

  // Advance / tx form
  const [txHolderId, setTxHolderId] = useState(
    holders[0]?.custody_holder_id ?? ""
  );
  const [txType, setTxType] = useState<
    "advance_issued" | "reimbursement" | "return_to_company" | "worker_advance"
  >("advance_issued");
  const [txAmount, setTxAmount] = useState("");
  const [txRef, setTxRef] = useState("");
  const [txNotes, setTxNotes] = useState("");

  // Field expense form
  const [expProjectId, setExpProjectId] = useState(projects[0]?.id ?? "");
  const [expDate, setExpDate] = useState("2026-12-28");
  const [expSubCat, setExpSubCat] =
    useState<FieldExpenseSubCategory>("purchases");
  const [expAmount, setExpAmount] = useState("");
  const [expVatMode, setExpVatMode] = useState<ExpenseVatMode>("inclusive");
  const [expVatPct, setExpVatPct] = useState("15");
  const [expPaySource, setExpPaySource] =
    useState<PaymentSource>("employee_custody");
  const [expHolderId, setExpHolderId] = useState(
    holders[0]?.custody_holder_id ?? ""
  );
  const [expDesc, setExpDesc] = useState("");
  const [expRef, setExpRef] = useState("");

  // Payroll payment form
  const unpaidSheets = useMemo(
    () => approvedSheets.filter((s) => s.payment_status !== "paid"),
    [approvedSheets]
  );
  const [paySheetId, setPaySheetId] = useState(unpaidSheets[0]?.id ?? "");
  const [payAmount, setPayAmount] = useState("");
  const [paySource, setPaySource] =
    useState<PaymentSource>("employee_custody");
  const [payHolderId, setPayHolderId] = useState(
    holders[0]?.custody_holder_id ?? ""
  );
  const [payRef, setPayRef] = useState("");

  const holdersMap = useMemo(() => {
    const m = new Map<string, CustodyHolderBalanceRow>();
    for (const h of holders) m.set(h.custody_holder_id, h);
    return m;
  }, [holders]);

  const vatPreview = useMemo(() => {
    const raw = Number(expAmount);
    if (!Number.isFinite(raw) || raw <= 0) return null;
    try {
      return calculateFieldExpenseVat(
        raw,
        expVatMode,
        expVatMode === "exempt" ? 0 : Number(expVatPct) || 0
      );
    } catch {
      return null;
    }
  }, [expAmount, expVatMode, expVatPct]);

  const expSelectedHolder = holdersMap.get(expHolderId);
  const expWillOverdraft =
    expPaySource === "employee_custody" &&
    expSelectedHolder &&
    vatPreview &&
    willExceedCustodyBalance(
      expSelectedHolder.current_balance,
      vatPreview.grossAmount
    );

  const paySelectedHolder = holdersMap.get(payHolderId);
  const payWillOverdraft =
    paySource === "employee_custody" &&
    paySelectedHolder &&
    Number(payAmount) > 0 &&
    willExceedCustodyBalance(
      paySelectedHolder.current_balance,
      Number(payAmount)
    );

  const totalIssued = holders.reduce((s, h) => s + h.total_issued, 0);
  const totalBalance = holders.reduce((s, h) => s + h.current_balance, 0);
  const negativeHoldersCount = holders.filter(
    (h) => h.is_negative_balance
  ).length;

  const handleSaveHolder = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    startTransition(async () => {
      const res = await upsertCustodyHolderAction({
        holder_code: holderCode,
        full_name: holderName,
        role_title: holderTitle,
        phone: holderPhone,
      });
      setNotice({ kind: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) {
        setActiveForm("none");
        setHolderCode("");
        setHolderName("");
        setHolderTitle("");
        setHolderPhone("");
        router.refresh();
      }
    });
  };

  const handleSaveTx = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    startTransition(async () => {
      const res = await issueCustodyTxAction({
        custody_holder_id: txHolderId,
        tx_type: txType,
        amount: txAmount,
        reference_no: txRef,
        notes: txNotes,
      });
      setNotice({ kind: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) {
        setActiveForm("none");
        setTxAmount("");
        setTxRef("");
        setTxNotes("");
        router.refresh();
      }
    });
  };

  const handleSaveExpense = (e: React.FormEvent) => {
    e.preventDefault();
    if (expWillOverdraft) {
      const ok = window.confirm(
        "تنبيه: هذا المصروف أكبر من رصيد العهدة المتاح وسيصبح الرصيد سالباً (مستحق للمشرف للتعويض). هل تريد المتابعة؟"
      );
      if (!ok) return;
    }
    setNotice(null);
    startTransition(async () => {
      const res = await recordFieldExpenseAction({
        project_id: expProjectId,
        cost_date: expDate,
        expense_sub_category: expSubCat,
        amount_input: expAmount,
        vat_mode: expVatMode,
        vat_pct: expVatMode === "exempt" ? 0 : expVatPct,
        payment_source: expPaySource,
        custody_holder_id:
          expPaySource === "employee_custody" ? expHolderId : null,
        description: expDesc,
        reference_no: expRef,
      });
      setNotice({ kind: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) {
        setActiveForm("none");
        setExpAmount("");
        setExpDesc("");
        setExpRef("");
        router.refresh();
      }
    });
  };

  const handleSavePayrollPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (payWillOverdraft) {
      const ok = window.confirm(
        "تنبيه: مبلغ السداد أكبر من رصيد العهدة المتاح وسيصبح الرصيد سالباً (مستحق للمشرف للتعويض). هل تريد المتابعة؟"
      );
      if (!ok) return;
    }
    setNotice(null);
    startTransition(async () => {
      const res = await recordPayrollPaymentAction({
        sheet_id: paySheetId,
        amount: payAmount,
        payment_source: paySource,
        custody_holder_id:
          paySource === "employee_custody" ? payHolderId : null,
        reference_no: payRef,
      });
      setNotice({ kind: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) {
        setActiveForm("none");
        setPayAmount("");
        setPayRef("");
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-6">
      {notice ? (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium ${
            notice.kind === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-900 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-200"
          }`}
        >
          {notice.kind === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      ) : null}

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
          <p className="text-xs font-medium text-muted-foreground">
            {isEn ? "Total Custodies Issued" : "إجمالي العُهَد المصروفة"}
          </p>
          <p className="mt-2 text-2xl font-bold text-foreground tabular-nums">
            {formatSAR(totalIssued, "0", locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
          <p className="text-xs font-medium text-muted-foreground">
            {isEn
              ? "Net Available Balance for Settlement"
              : "صافي الرصيد المتاح للتصفية"}
          </p>
          <p
            className={`mt-2 text-2xl font-bold tabular-nums ${
              totalBalance < 0 ? "text-danger" : "text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {formatSAR(totalBalance, "0", locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
          <p className="text-xs font-medium text-muted-foreground">
            {isEn
              ? "Negative Balances (Due to Supervisor)"
              : "عُهَد برصيد سالب (مستحق للمشرف)"}
          </p>
          <p className="mt-2 text-2xl font-bold text-warning tabular-nums">
            {negativeHoldersCount}
          </p>
        </div>
      </div>

      {/* Action Buttons */}
      {canWrite ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              setActiveForm(activeForm === "holder" ? "none" : "holder")
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold hover:bg-muted"
          >
            <Plus className="h-4 w-4" />
            <span>{isEn ? "New Custody Holder" : "مشرف عهدة جديد"}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              setActiveForm(activeForm === "advance" ? "none" : "advance")
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <Wallet className="h-4 w-4" />
            <span>
              {isEn ? "Issue Custody / Balance Tx" : "صرف عهدة / حركة رصيد"}
            </span>
          </button>
          <button
            type="button"
            onClick={() =>
              setActiveForm(activeForm === "expense" ? "none" : "expense")
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold hover:bg-muted"
          >
            <Receipt className="h-4 w-4 text-warning" />
            <span>
              {isEn
                ? "Record Field Expense (with VAT)"
                : "تسجيل مصروف ميداني (مع الضريبة)"}
            </span>
          </button>
          <button
            type="button"
            onClick={() =>
              setActiveForm(activeForm === "payroll" ? "none" : "payroll")
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-500/20 dark:text-emerald-200"
          >
            <Banknote className="h-4 w-4" />
            <span>
              {isEn
                ? "Pay Approved Payroll (Cash Only)"
                : "سداد كشف أجور معتمد (كاش فقط)"}
            </span>
          </button>
        </div>
      ) : null}

      {/* Form: Holder */}
      {activeForm === "holder" && canWrite ? (
        <form
          onSubmit={handleSaveHolder}
          className="space-y-3 rounded-2xl border border-border bg-card p-5 shadow-xs"
        >
          <h3 className="text-sm font-bold">إضافة مشرف / مسؤول عهدة</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <input
              required
              placeholder="الكود (مثال: HLD-01)"
              value={holderCode}
              onChange={(e) => setHolderCode(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="الاسم الكامل"
              value={holderName}
              onChange={(e) => setHolderName(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
            <input
              placeholder="المسمى الوظيفي"
              value={holderTitle}
              onChange={(e) => setHolderTitle(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
            <input
              placeholder="رقم الجوال"
              value={holderPhone}
              onChange={(e) => setHolderPhone(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setActiveForm("none")}
              className="rounded-xl border border-border px-4 py-2 text-xs font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
            >
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "حفظ"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Form: Advance / Balance Tx */}
      {activeForm === "advance" && canWrite ? (
        <form
          onSubmit={handleSaveTx}
          className="space-y-3 rounded-2xl border border-border bg-card p-5 shadow-xs"
        >
          <h3 className="text-sm font-bold">تسجيل حركة عهدة نقدية</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <select
              value={txHolderId}
              onChange={(e) => setTxHolderId(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="">— اختر المشرف —</option>
              {holders.map((h) => (
                <option key={h.custody_holder_id} value={h.custody_holder_id}>
                  {h.full_name} ({formatSAR(h.current_balance)})
                </option>
              ))}
            </select>
            <select
              value={txType}
              onChange={(e) =>
                setTxType(
                  e.target.value as
                    | "advance_issued"
                    | "reimbursement"
                    | "return_to_company"
                    | "worker_advance"
                )
              }
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="advance_issued">صرف عهدة جديدة (+)</option>
              <option value="reimbursement">تعويض للمشرف (+)</option>
              <option value="worker_advance">صرف سلفة عامل (-)</option>
              <option value="return_to_company">رد فائض للشركة (-)</option>
            </select>
            <input
              required
              type="number"
              min="0.01"
              step="0.01"
              placeholder="المبلغ (ر.س)"
              value={txAmount}
              onChange={(e) => setTxAmount(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
            />
            <input
              placeholder="المرجع / رقم الحوالة"
              value={txRef}
              onChange={(e) => setTxRef(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
          </div>
          <input
            placeholder="ملاحظات"
            value={txNotes}
            onChange={(e) => setTxNotes(e.target.value)}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setActiveForm("none")}
              className="rounded-xl border border-border px-4 py-2 text-xs font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
            >
              حفظ الحركة
            </button>
          </div>
        </form>
      ) : null}

      {/* Form: Field Expense with VAT */}
      {activeForm === "expense" && canWrite ? (
        <form
          onSubmit={handleSaveExpense}
          className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-xs"
        >
          <h3 className="text-sm font-bold">
            تسجيل مصروف ميداني (الصافي على تكلفة المشروع، والإجمالي شامل الضريبة على العهدة)
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <select
              value={expProjectId}
              onChange={(e) => setExpProjectId(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="">— اختر المشروع —</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.project_code})
                </option>
              ))}
            </select>
            <input
              type="date"
              value={expDate}
              onChange={(e) => setExpDate(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
            <select
              value={expSubCat}
              onChange={(e) =>
                setExpSubCat(e.target.value as FieldExpenseSubCategory)
              }
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            >
              {Object.entries(EXPENSE_SUB_CATEGORY_LABELS_AR).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <input
              required
              type="number"
              min="0.01"
              step="0.01"
              placeholder="المبلغ (ر.س)"
              value={expAmount}
              onChange={(e) => setExpAmount(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <select
              value={expVatMode}
              onChange={(e) => {
                const m = e.target.value as ExpenseVatMode;
                setExpVatMode(m);
                setExpVatPct(m === "exempt" ? "0" : "15");
              }}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            >
              {Object.entries(VAT_MODE_LABELS_AR).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              disabled={expVatMode === "exempt"}
              value={expVatMode === "exempt" ? "0" : expVatPct}
              onChange={(e) => setExpVatPct(e.target.value)}
              placeholder="نسبة الضريبة %"
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums disabled:opacity-50"
            />
            <select
              value={expPaySource}
              onChange={(e) => setExpPaySource(e.target.value as PaymentSource)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="employee_custody">من عهدة مشرف</option>
              <option value="company_account">من حساب الشركة</option>
            </select>
            {expPaySource === "employee_custody" ? (
              <select
                value={expHolderId}
                onChange={(e) => setExpHolderId(e.target.value)}
                className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
              >
                <option value="">— اختر المشرف —</option>
                {holders.map((h) => (
                  <option key={h.custody_holder_id} value={h.custody_holder_id}>
                    {h.full_name} ({formatSAR(h.current_balance)})
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              placeholder="الوصف"
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
            <input
              placeholder="رقم الفاتورة / المرجع"
              value={expRef}
              onChange={(e) => setExpRef(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            />
          </div>

          {vatPreview ? (
            <div className="flex flex-wrap gap-4 rounded-xl border border-border bg-muted/40 p-3 text-xs font-semibold">
              <span>
                الصافي (تكلفة المشروع):{" "}
                <span className="text-primary tabular-nums dark:text-accent">
                  {formatSAR(vatPreview.netAmount)}
                </span>
              </span>
              <span>
                الضريبة ({vatPreview.vatPct}%):{" "}
                <span className="tabular-nums">
                  {formatSAR(vatPreview.vatAmount)}
                </span>
              </span>
              <span>
                الإجمالي (يُخصم من العهدة):{" "}
                <span className="text-emerald-700 tabular-nums dark:text-emerald-300">
                  {formatSAR(vatPreview.grossAmount)}
                </span>
              </span>
            </div>
          ) : null}

          {expWillOverdraft ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-400 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                تنبيه: المصروف أكبر من رصيد العهدة المتاح — سيُظهر الرصيد كـ{" "}
                <strong>«مستحق للمشرف (رصيد سالب للتعويض)»</strong>.
              </span>
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setActiveForm("none")}
              className="rounded-xl border border-border px-4 py-2 text-xs font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
            >
              حفظ المصروف
            </button>
          </div>
        </form>
      ) : null}

      {/* Form: Payroll Cash Settlement ONLY */}
      {activeForm === "payroll" && canWrite ? (
        <form
          onSubmit={handleSavePayrollPayment}
          className="space-y-4 rounded-2xl border border-emerald-500/30 bg-card p-5 shadow-xs"
        >
          <h3 className="text-sm font-bold text-foreground">
            سداد كشف أجور معتمد — حركة كاش فقط (لا تُكرر تكلفة المشروع)
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <select
              value={paySheetId}
              onChange={(e) => setPaySheetId(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="">— اختر كشف أجور معتمد —</option>
              {unpaidSheets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.sheet_number} (المتبقي:{" "}
                  {formatSAR(s.total_net_payable - s.total_paid_amount)})
                </option>
              ))}
            </select>
            <input
              required
              type="number"
              min="0.01"
              step="0.01"
              placeholder="مبلغ السداد (ر.س)"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums"
            />
            <select
              value={paySource}
              onChange={(e) => setPaySource(e.target.value as PaymentSource)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="employee_custody">من عهدة مشرف</option>
              <option value="company_account">من حساب الشركة</option>
            </select>
            {paySource === "employee_custody" ? (
              <select
                value={payHolderId}
                onChange={(e) => setPayHolderId(e.target.value)}
                className="rounded-xl border border-border bg-background px-3 py-2 text-sm"
              >
                <option value="">— اختر المشرف —</option>
                {holders.map((h) => (
                  <option key={h.custody_holder_id} value={h.custody_holder_id}>
                    {h.full_name} ({formatSAR(h.current_balance)})
                  </option>
                ))}
              </select>
            ) : null}
          </div>
          {payWillOverdraft ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-400 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                تنبيه: مبلغ السداد يتجاوز رصيد العهدة المتاح — سيظهر الرصيد سالباً
                كمستحق للمشرف للتعويض.
              </span>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setActiveForm("none")}
              className="rounded-xl border border-border px-4 py-2 text-xs font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              تسجيل السداد (كاش فقط)
            </button>
          </div>
        </form>
      ) : null}

      {/* Holders Balance Table */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <span className="text-sm font-bold">أرصدة مشرفي العُهَد</span>
          <ExportButtons
            size="xs"
            disabled={holders.length === 0 && ledger.length === 0}
            xlsxLabel={tExport("btn_excel_all", "ar")}
            csvLabel={tExport("btn_csv_holders", "ar")}
            onExportXlsx={() => {
              const holderCols = getCustodyHolderExportColumns("ar");
              const ledgerCols = getCustodyLedgerExportColumns(
                "ar",
                (hid) => holdersMap.get(hid)?.full_name ?? "—",
                (t) => TX_TYPE_LABELS_AR[t]
              );
              downloadXlsx({
                report: "Custodies",
                scope: "All",
                locale: "ar",
                sheets: [
                  asWorkbookSheet({
                    name: tExport("sheet_custody_holders", "ar"),
                    columns: holderCols,
                    rows: holders,
                  }),
                  asWorkbookSheet({
                    name: tExport("sheet_custody_ledger", "ar"),
                    columns: ledgerCols,
                    rows: ledger,
                  }),
                ],
              });
            }}
            onExportCsv={() => {
              downloadCsv({
                report: "Custody_Balances",
                scope: "All",
                locale: "ar",
                columns: getCustodyHolderExportColumns("ar"),
                rows: holders,
              });
            }}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-right text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                <th className="px-4 py-3">المشرف</th>
                <th className="px-4 py-3">إجمالي العُهَد</th>
                <th className="px-4 py-3">المصروف والمسدّد</th>
                <th className="px-4 py-3">الرد للشركة</th>
                <th className="px-4 py-3">التعويضات</th>
                <th className="px-4 py-3">الرصيد المتبقي</th>
                <th className="px-4 py-3 print:hidden">طباعة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {holders.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-xs text-muted-foreground"
                  >
                    لا يوجد مشرفو عُهَد مسجلون حالياً.
                  </td>
                </tr>
              ) : (
                holders.map((h) => (
                  <tr key={h.custody_holder_id} className="hover:bg-muted/40">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-foreground">
                        {h.full_name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {h.holder_code} {h.role_title ? `• ${h.role_title}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatSAR(h.total_issued)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatSAR(h.total_spent_and_settled)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatSAR(h.total_returned)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatSAR(h.total_reimbursed)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-bold tabular-nums ${
                            h.is_negative_balance
                              ? "text-danger"
                              : "text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          {formatSAR(h.current_balance)}
                        </span>
                        {h.is_negative_balance ? (
                          <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800 dark:bg-red-500/20 dark:text-red-200">
                            مستحق للمشرف للتعويض
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3 print:hidden">
                      <Link
                        href={`/print/custody/${h.custody_holder_id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>تصفية A4</span>
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <span className="text-sm font-bold">دفتر حركات العُهَد (Append-Only)</span>
          <ExportButtons
            size="xs"
            disabled={ledger.length === 0}
            csvLabel={tExport("btn_csv_ledger", "ar")}
            onExportXlsx={() => {
              const ledgerCols = getCustodyLedgerExportColumns(
                "ar",
                (hid) => holdersMap.get(hid)?.full_name ?? "—",
                (t) => TX_TYPE_LABELS_AR[t]
              );
              downloadXlsx({
                report: "Custody_Ledger",
                scope: "All",
                locale: "ar",
                sheets: [
                  asWorkbookSheet({
                    name: tExport("sheet_custody_ledger", "ar"),
                    columns: ledgerCols,
                    rows: ledger,
                  }),
                ],
              });
            }}
            onExportCsv={() => {
              downloadCsv({
                report: "Custody_Ledger",
                scope: "All",
                locale: "ar",
                columns: getCustodyLedgerExportColumns(
                  "ar",
                  (hid) => holdersMap.get(hid)?.full_name ?? "—",
                  (t) => TX_TYPE_LABELS_AR[t]
                ),
                rows: ledger,
              });
            }}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-right text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                <th className="px-4 py-3">التاريخ</th>
                <th className="px-4 py-3">المشرف</th>
                <th className="px-4 py-3">نوع الحركة</th>
                <th className="px-4 py-3">المبلغ</th>
                <th className="px-4 py-3">المرجع / البيان</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {ledger.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-xs text-muted-foreground"
                  >
                    لا توجد حركات مسجلة في دفتر العُهَد بعد.
                  </td>
                </tr>
              ) : (
                ledger.map((row) => (
                  <tr key={row.id} className="hover:bg-muted/40">
                    <td className="px-4 py-3 text-xs tabular-nums">
                      {formatRiyadhDate(row.tx_date)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">
                      {holdersMap.get(row.custody_holder_id)?.full_name ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {TX_TYPE_LABELS_AR[row.tx_type]}
                    </td>
                    <td
                      className={`px-4 py-3 font-semibold tabular-nums ${
                        row.direction === "in"
                          ? "text-emerald-700 dark:text-emerald-300"
                          : "text-danger"
                      }`}
                    >
                      {row.direction === "in" ? "+" : "-"}
                      {formatSAR(row.amount)}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {row.reference_no ? `${row.reference_no} — ` : ""}
                      {row.notes ?? "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
