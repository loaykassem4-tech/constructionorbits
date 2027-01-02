"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  BookUser,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  Info,
  Link2,
  Loader2,
  Plus,
  Search,
  Unlink,
  X,
} from "lucide-react";
import {
  createSubcontractorAction,
  linkSubcontractorContractAction,
  updateSubcontractorAction,
} from "@/app/(dashboard)/subcontractors/actions";
import { SubcontractorPerformanceTab } from "@/components/SubcontractorPerformanceTab";
import { SubcontractorPricingTab } from "@/components/SubcontractorPricingTab";
import { useLanguage } from "@/components/LanguageProvider";
import {
  asWorkbookSheet,
  downloadCsv,
  downloadXlsx,
  type TabularColumn,
} from "@/lib/export-tabular";
import { formatSAR } from "@/lib/format";
import {
  buildSubcontractorLedgerGroups,
  sumLedgerTotals,
  type SubcontractorContractLedgerRow,
  type SubcontractorRow,
} from "@/lib/subcontractor-ledger";
import type {
  SubcontractorEvaluationRow,
  SubcontractorPriceHistoryRow,
  SubcontractorQuoteRow,
  SubcontractorScorecardRow,
} from "@/lib/subcontracts";

interface LinkableContractSummary {
  id: string;
  project_id: string;
  contract_no: string;
  subcontractor_name: string;
  subcontractor_id: string | null;
  status: string;
  contract_value_sar: number;
}

interface ProjectOption {
  id: string;
  project_code: string;
  name: string;
}

export function SubcontractorsLedgerClient({
  subcontractors,
  ledgerRows,
  contracts,
  projects,
  scorecardRows = [],
  evaluations = [],
  priceHistory = [],
  quotes = [],
  canManage,
  canWriteEval = false,
  canApproveEval = false,
  canViewPricing = false,
  schemaMissing,
  phase1bSchemaMissing = false,
}: {
  subcontractors: SubcontractorRow[];
  ledgerRows: SubcontractorContractLedgerRow[];
  contracts: LinkableContractSummary[];
  projects: ProjectOption[];
  scorecardRows?: SubcontractorScorecardRow[];
  evaluations?: SubcontractorEvaluationRow[];
  priceHistory?: SubcontractorPriceHistoryRow[];
  quotes?: SubcontractorQuoteRow[];
  canManage: boolean;
  canWriteEval?: boolean;
  canApproveEval?: boolean;
  canViewPricing?: boolean;
  schemaMissing: boolean;
  phase1bSchemaMissing?: boolean;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();

  const [activeTab, setActiveTab] = useState<
    "ledger" | "master" | "performance" | "pricing"
  >("ledger");
  const [projectFilter, setProjectFilter] = useState("");
  const [subFilter, setSubFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  // Create / Edit Subcontractor Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<SubcontractorRow | null>(null);
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [crNumber, setCrNumber] = useState("");
  const [vatNumber, setVatNumber] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [isActive, setIsActive] = useState(true);

  // Manual Link Modal state
  const [linkingContract, setLinkingContract] =
    useState<LinkableContractSummary | null>(null);
  const [selectedSubId, setSelectedSubId] = useState<string>("");
  const [linkReason, setLinkReason] = useState("");

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const subMap = useMemo(
    () => new Map(subcontractors.map((s) => [s.id, s])),
    [subcontractors]
  );

  const activeSubcontractors = useMemo(
    () => subcontractors.filter((s) => s.is_active),
    [subcontractors]
  );

  const filteredLedgerRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ledgerRows.filter((row) => {
      if (projectFilter && row.project_id !== projectFilter) return false;
      if (subFilter === "__unlinked__") {
        if (row.subcontractor_id !== null) return false;
      } else if (subFilter && row.subcontractor_id !== subFilter) {
        return false;
      }
      if (q) {
        const hay = [
          row.contract_no,
          row.project_code,
          row.project_name,
          row.subcontractor_name_ar ?? "",
          row.subcontractor_name_en ?? "",
          row.contract_subcontractor_name,
          row.subcontractor_cr_number ?? "",
          row.subcontractor_vat_number ?? row.contract_subcontractor_vat_no ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ledgerRows, projectFilter, subFilter, searchQuery]);

  const groups = useMemo(
    () => buildSubcontractorLedgerGroups(filteredLedgerRows),
    [filteredLedgerRows]
  );

  const grandTotals = useMemo(
    () => sumLedgerTotals(filteredLedgerRows),
    [filteredLedgerRows]
  );

  const openCreateModal = () => {
    setEditingSub(null);
    setNameAr("");
    setNameEn("");
    setCrNumber("");
    setVatNumber("");
    setContactName("");
    setContactPhone("");
    setContactEmail("");
    setNotes("");
    setIsActive(true);
    setModalOpen(true);
  };

  const openEditModal = (sub: SubcontractorRow) => {
    setEditingSub(sub);
    setNameAr(sub.name_ar);
    setNameEn(sub.name_en ?? "");
    setCrNumber(sub.cr_number ?? "");
    setVatNumber(sub.vat_number ?? "");
    setContactName(sub.contact_name ?? "");
    setContactPhone(sub.contact_phone ?? "");
    setContactEmail(sub.contact_email ?? "");
    setNotes(sub.notes ?? "");
    setIsActive(sub.is_active);
    setModalOpen(true);
  };

  const openLinkModal = (contract: LinkableContractSummary) => {
    setLinkingContract(contract);
    setSelectedSubId(contract.subcontractor_id ?? "");
    setLinkReason("");
  };

  const handleSaveSubcontractor = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    startTransition(async () => {
      const res = editingSub
        ? await updateSubcontractorAction({
            subcontractorId: editingSub.id,
            nameAr,
            nameEn,
            crNumber,
            vatNumber,
            contactName,
            contactPhone,
            contactEmail,
            notes,
            isActive,
          })
        : await createSubcontractorAction({
            nameAr,
            nameEn,
            crNumber,
            vatNumber,
            contactName,
            contactPhone,
            contactEmail,
            notes,
          });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) {
        setModalOpen(false);
        router.refresh();
      }
    });
  };

  const handleSaveLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkingContract) return;
    setNotice(null);
    startTransition(async () => {
      const res = await linkSubcontractorContractAction({
        contractId: linkingContract.id,
        subcontractorId: selectedSubId ? selectedSubId : null,
        reason: linkReason,
      });
      setNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) {
        setLinkingContract(null);
        router.refresh();
      }
    });
  };

  const handleExport = (format: "xlsx" | "csv") => {
    const columns: TabularColumn<SubcontractorContractLedgerRow>[] = [
      {
        key: "subcontractor",
        header: isEn ? "Subcontractor" : "المقاول",
        value: (r) =>
          r.subcontractor_name_ar
            ? isEn && r.subcontractor_name_en
              ? r.subcontractor_name_en
              : r.subcontractor_name_ar
            : `${r.contract_subcontractor_name} (${isEn ? "Unlinked" : "غير مربوط"})`,
        width: 28,
      },
      {
        key: "contract_no",
        header: isEn ? "Contract No." : "رقم العقد",
        value: (r) => r.contract_no,
        width: 14,
      },
      {
        key: "project",
        header: isEn ? "Project" : "المشروع",
        value: (r) => `${r.project_code} — ${r.project_name}`,
        width: 24,
      },
      {
        key: "original_value",
        header: isEn ? "Contract Value (SAR)" : "قيمة العقد",
        kind: "number",
        value: (r) => r.original_contract_value_sar,
      },
      {
        key: "approved_vos",
        header: isEn ? "Approved VOs (SAR)" : "أوامر التغيير المعتمدة",
        kind: "number",
        value: (r) => r.approved_vos_sar,
      },
      {
        key: "revised_value",
        header: isEn ? "Revised Value (SAR)" : "القيمة المعدلة",
        kind: "number",
        value: (r) => r.revised_contract_value_sar,
      },
      {
        key: "opening_cert",
        header: isEn ? "Opening Certified Gross" : "رصيد معتمد افتتاحي",
        kind: "number",
        value: (r) => r.opening_certified_gross_sar,
      },
      {
        key: "adv_paid",
        header: isEn ? "Advance Paid" : "الدفعة المقدمة المدفوعة",
        kind: "number",
        value: (r) => r.total_advance_paid_sar,
      },
      {
        key: "adv_rec",
        header: isEn ? "Advance Recovered" : "الدفعة المستردة",
        kind: "number",
        value: (r) => r.total_advance_recovered_sar,
      },
      {
        key: "ret_held",
        header: isEn ? "Retention Held" : "الضمان المحتجز",
        kind: "number",
        value: (r) => r.total_retention_held_sar,
      },
      {
        key: "ret_rel",
        header: isEn ? "Retention Released" : "الضمان المصروف",
        kind: "number",
        value: (r) => r.total_retention_released_sar,
      },
      {
        key: "certified",
        header: isEn ? "Certified Net Payable" : "المعتمد الصافي",
        kind: "number",
        value: (r) => r.certified_net_payable_sar,
      },
      {
        key: "paid",
        header: isEn ? "Paid (Full IPCs)" : "المدفوع (مستخلصات كاملة)",
        kind: "number",
        value: (r) => r.paid_net_payable_sar,
      },
      {
        key: "balance_due",
        header: isEn ? "Balance Due" : "الرصيد المستحق",
        kind: "number",
        value: (r) => r.balance_due_sar,
      },
      {
        key: "untracked",
        header: isEn ? "Partial / Pre-Cutoff Paid" : "دفعات جزئية / مدفوع ما قبل القطع",
        value: () => (isEn ? "Not tracked" : "غير متتبع"),
        width: 22,
      },
    ];

    if (format === "csv") {
      downloadCsv({
        report: "Subcontractor_Ledger",
        scope: projectFilter ? (projectMap.get(projectFilter)?.project_code ?? "Project") : "All",
        columns,
        rows: filteredLedgerRows,
        locale,
      });
    } else {
      downloadXlsx({
        report: "Subcontractor_Ledger",
        scope: projectFilter ? (projectMap.get(projectFilter)?.project_code ?? "Project") : "All",
        sheets: [
          asWorkbookSheet({
            name: isEn ? "Subcontractor Ledger" : "كشف حساب المقاولين",
            columns,
            rows: filteredLedgerRows,
          }),
        ],
        locale,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary dark:bg-accent/15 dark:text-accent">
            <BookUser className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-foreground sm:text-2xl">
              {isEn
                ? "Subcontractor Master & Ledger"
                : "دليل وكشف حساب المقاولين"}
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {isEn
                ? "Approved-only subcontractor financial ledger, master directory, and audited manual contract linking."
                : "كشف حساب المقاولين من السجلات المعتمدة فقط، دليل المقاولين، والربط اليدوي الموثّق للعقود."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === "ledger" && !schemaMissing ? (
            <>
              <button
                type="button"
                onClick={() => handleExport("xlsx")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport("csv")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </button>
            </>
          ) : null}
          {canManage && !schemaMissing ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" />
              <span>{isEn ? "New Subcontractor" : "إضافة مقاول"}</span>
            </button>
          ) : null}
        </div>
      </div>

      {schemaMissing ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-bold">
              {isEn
                ? "Migration 000021 not applied yet"
                : "لم يتم تطبيق الترحيل 000021 بعد"}
            </p>
            <p className="mt-1 text-xs opacity-90">
              {isEn
                ? "Apply supabase/migrations/20261230000021_subcontractors_master_and_ledger.sql in Supabase SQL Editor to enable the Subcontractor Master and Ledger."
                : "يرجى تطبيق ملف الترحيل 20261230000021_subcontractors_master_and_ledger.sql في Supabase لتفعيل دليل وكشف حساب المقاولين."}
            </p>
          </div>
        </div>
      ) : null}

      {notice ? (
        <div
          role="alert"
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.tone === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          }`}
        >
          {notice.tone === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      ) : null}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("ledger")}
          className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === "ledger"
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-muted-foreground hover:text-foreground"
          }`}
        >
          {isEn ? "Subcontractor Ledger" : "كشف حساب المقاول"} ({filteredLedgerRows.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("master")}
          className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === "master"
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-muted-foreground hover:text-foreground"
          }`}
        >
          {isEn
            ? "Subcontractor Master & Manual Linking"
            : "دليل المقاولين والربط اليدوي"}{" "}
          ({subcontractors.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("performance")}
          className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === "performance"
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-muted-foreground hover:text-foreground"
          }`}
        >
          {isEn ? "Performance & Evaluations" : "التقييم والأداء"} (
          {evaluations.length})
        </button>
        {canViewPricing ? (
          <button
            type="button"
            onClick={() => setActiveTab("pricing")}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
              activeTab === "pricing"
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {isEn ? "Pricing & Comparison" : "الأسعار والمقارنة"} (
            {priceHistory.length})
          </button>
        ) : null}
      </div>

      {/* TAB 1: SUBCONTRACTOR LEDGER */}
      {activeTab === "ledger" ? (
        <div className="space-y-5">
          {/* Untracked Figures Transparency Banner */}
          <div className="flex items-start gap-2.5 rounded-xl border border-sky-300/70 bg-sky-50/70 px-4 py-3 text-xs text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-0.5">
              <p className="font-bold">
                {isEn
                  ? "Approved records only — Untracked items clearly marked"
                  : "تُحتسب السجلات المعتمدة فقط — البنود غير المتتبعة موضحة صراحة"}
              </p>
              <p className="opacity-90">
                {isEn
                  ? "Partial IPC payments, pre-cutoff paid/balance-due amounts, pre-cutoff retention releases, and ad-hoc non-IPC payments have no source record in the database and are labeled 'Not tracked' (never derived or assumed)."
                  : "الدفعات الجزئية للمستخلصات، والمدفوع/الرصيد المستحق قبل تاريخ القطع (Cutoff)، والضمان المصروف قبل القطع، والدفعات خارج المستخلصات لا تملك سجلاً مصدرياً وتُعرض كـ «غير متتبع» دون افتراض أو استنتاج."}
              </p>
            </div>
          </div>

          {/* Filters */}
          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-3">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isEn
                    ? "Search subcontractor, contract, CR, VAT..."
                    : "بحث باسم المقاول، رقم العقد، السجل، الضريبي..."
                }
                className="w-full rounded-xl border border-border bg-background py-2 pe-3 ps-9 text-xs text-foreground"
              />
            </div>

            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              <option value="">{isEn ? "All Projects" : "جميع المشاريع"}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_code} — {p.name}
                </option>
              ))}
            </select>

            <select
              value={subFilter}
              onChange={(e) => setSubFilter(e.target.value)}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              <option value="">
                {isEn ? "All Subcontractors (Linked & Unlinked)" : "جميع المقاولين (مربوط وغير مربوط)"}
              </option>
              <option value="__unlinked__">
                {isEn ? "Unlinked Contracts Only" : "العقود غير المربوطة فقط"}
              </option>
              {subcontractors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name_ar}
                  {s.name_en ? ` — ${s.name_en}` : ""}
                </option>
              ))}
            </select>
          </div>

          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            <div className="rounded-2xl border border-border bg-card p-3.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isEn ? "Revised Contract Value" : "قيمة العقود المعدّلة"}
              </p>
              <p className="mt-1 text-base font-bold text-foreground tabular-nums">
                {formatSAR(grandTotals.revised_contract_value_sar, locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-3.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isEn ? "Certified (Net)" : "المعتمد الصافي"}
              </p>
              <p className="mt-1 text-base font-bold text-foreground tabular-nums">
                {formatSAR(grandTotals.certified_net_payable_sar, locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-3.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isEn ? "Paid (Full IPCs)" : "المدفوع"}
              </p>
              <p className="mt-1 text-base font-bold text-emerald-700 tabular-nums dark:text-emerald-300">
                {formatSAR(grandTotals.paid_net_payable_sar, locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-3.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isEn ? "Balance Due" : "الرصيد المستحق"}
              </p>
              <p className="mt-1 text-base font-bold text-amber-700 tabular-nums dark:text-amber-300">
                {formatSAR(grandTotals.balance_due_sar, locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-3.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isEn ? "Advance Balance" : "رصيد الدفعة المقدمة"}
              </p>
              <p className="mt-1 text-base font-bold text-foreground tabular-nums">
                {formatSAR(grandTotals.advance_balance_sar, locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-3.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isEn ? "Retention Held (Net)" : "صافي الضمان المحتجز"}
              </p>
              <p className="mt-1 text-base font-bold text-foreground tabular-nums">
                {formatSAR(grandTotals.retention_balance_sar, locale)}
              </p>
            </div>
          </div>

          {/* Grouped Ledger Table */}
          {groups.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
              {isEn
                ? "No approved subcontractor contracts match the current filters."
                : "لا توجد عقود مقاولين معتمدة مطابقة لمعايير التصفية الحالية."}
            </div>
          ) : (
            <div className="space-y-3">
              {groups.map((grp) => {
                const isExpanded = Boolean(expandedGroups[grp.key]);
                return (
                  <div
                    key={grp.key}
                    className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-bold text-foreground">
                            {isEn && grp.displayNameEn
                              ? grp.displayNameEn
                              : grp.displayNameAr}
                          </h2>
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              grp.isLinked
                                ? "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30"
                                : "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30"
                            }`}
                          >
                            {grp.isLinked
                              ? isEn
                                ? `Linked (${grp.contracts.length} contracts)`
                                : `مربوط (${grp.contracts.length} عقود)`
                              : isEn
                                ? "Unlinked Contract"
                                : "عقد غير مربوط"}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {grp.crNumber
                            ? `${isEn ? "CR" : "السجل"}: ${grp.crNumber} • `
                            : ""}
                          {grp.vatNumber
                            ? `${isEn ? "VAT" : "الضريبي"}: ${grp.vatNumber}`
                            : isEn
                              ? "No VAT registered"
                              : "غير مسجل ضريبياً"}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                        <div className="text-end">
                          <p className="text-[10px] text-muted-foreground">
                            {isEn ? "Revised Value" : "القيمة المعدّلة"}
                          </p>
                          <p className="font-bold text-foreground">
                            {formatSAR(grp.totals.revised_contract_value_sar, locale)}
                          </p>
                        </div>
                        <div className="text-end">
                          <p className="text-[10px] text-muted-foreground">
                            {isEn ? "Certified / Paid" : "المعتمد / المدفوع"}
                          </p>
                          <p className="font-bold text-foreground">
                            {formatSAR(grp.totals.certified_net_payable_sar, locale)} /{" "}
                            <span className="text-emerald-700 dark:text-emerald-300">
                              {formatSAR(grp.totals.paid_net_payable_sar, locale)}
                            </span>
                          </p>
                        </div>
                        <div className="text-end">
                          <p className="text-[10px] text-muted-foreground">
                            {isEn ? "Balance Due" : "الرصيد المستحق"}
                          </p>
                          <p className="font-bold text-amber-700 dark:text-amber-300">
                            {formatSAR(grp.totals.balance_due_sar, locale)}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedGroups((prev) => ({
                              ...prev,
                              [grp.key]: !prev[grp.key],
                            }))
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                        >
                          <span>
                            {isExpanded
                              ? isEn
                                ? "Hide Breakdown"
                                : "إخفاء التفصيل"
                              : isEn
                                ? "Contract Breakdown"
                                : "تفصيل العقود"}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isExpanded ? (
                      <div className="overflow-x-auto border-t border-border bg-muted/20 p-3">
                        <table className="w-full min-w-[980px] border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-border text-muted-foreground">
                              <th className="px-2 py-2 text-start font-semibold">
                                {isEn ? "Contract / Project" : "العقد / المشروع"}
                              </th>
                              <th className="px-2 py-2 text-end font-semibold">
                                {isEn ? "Contract + VOs" : "العقد + التغييرات"}
                              </th>
                              <th className="px-2 py-2 text-end font-semibold">
                                {isEn ? "Opening Cert. Gross" : "افتتاحي معتمد"}
                              </th>
                              <th className="px-2 py-2 text-end font-semibold">
                                {isEn ? "Advance (Paid / Rec.)" : "الدفعة (مدفوع / مسترد)"}
                              </th>
                              <th className="px-2 py-2 text-end font-semibold">
                                {isEn ? "Retention (Held / Rel.)" : "الضمان (محتجز / مصروف)"}
                              </th>
                              <th className="px-2 py-2 text-end font-semibold">
                                {isEn ? "Certified / Paid" : "المعتمد / المدفوع"}
                              </th>
                              <th className="px-2 py-2 text-end font-semibold">
                                {isEn ? "Balance Due" : "الرصيد المستحق"}
                              </th>
                              <th className="px-2 py-2 text-center font-semibold">
                                {isEn ? "Partial / Pre-Cutoff Paid" : "جزئي / مدفوع قبل القطع"}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {grp.contracts.map((c) => (
                              <tr
                                key={c.contract_id}
                                className="border-b border-border/60 last:border-b-0"
                              >
                                <td className="px-2 py-2.5">
                                  <Link
                                    href={`/subcontracts/${c.contract_id}`}
                                    className="font-bold text-primary hover:underline dark:text-accent"
                                  >
                                    {c.contract_no}
                                  </Link>
                                  <p className="text-[11px] text-muted-foreground">
                                    {c.project_code} — {c.project_name}
                                  </p>
                                </td>
                                <td className="px-2 py-2.5 text-end tabular-nums">
                                  <p className="font-semibold">
                                    {formatSAR(c.revised_contract_value_sar, locale)}
                                  </p>
                                  <p className="text-[10px] text-muted-foreground">
                                    {formatSAR(c.original_contract_value_sar, locale)} +{" "}
                                    {formatSAR(c.approved_vos_sar, locale)}
                                  </p>
                                </td>
                                <td className="px-2 py-2.5 text-end tabular-nums">
                                  {c.opening_status === "approved" ? (
                                    formatSAR(c.opening_certified_gross_sar, locale)
                                  ) : (
                                    <span className="text-muted-foreground">—</span>
                                  )}
                                </td>
                                <td className="px-2 py-2.5 text-end tabular-nums">
                                  <p>{formatSAR(c.total_advance_paid_sar, locale)}</p>
                                  <p className="text-[10px] text-muted-foreground">
                                    {isEn ? "Rec:" : "مسترد:"}{" "}
                                    {formatSAR(c.total_advance_recovered_sar, locale)}
                                  </p>
                                </td>
                                <td className="px-2 py-2.5 text-end tabular-nums">
                                  <p>{formatSAR(c.total_retention_held_sar, locale)}</p>
                                  <p className="text-[10px] text-muted-foreground">
                                    {isEn ? "Rel:" : "مصروف:"}{" "}
                                    {formatSAR(c.total_retention_released_sar, locale)}
                                  </p>
                                </td>
                                <td className="px-2 py-2.5 text-end tabular-nums">
                                  <p>{formatSAR(c.certified_net_payable_sar, locale)}</p>
                                  <p className="text-[10px] text-emerald-700 dark:text-emerald-300">
                                    {isEn ? "Paid:" : "مدفوع:"}{" "}
                                    {formatSAR(c.paid_net_payable_sar, locale)}
                                  </p>
                                </td>
                                <td className="px-2 py-2.5 text-end font-bold text-amber-700 tabular-nums dark:text-amber-300">
                                  {formatSAR(c.balance_due_sar, locale)}
                                </td>
                                <td className="px-2 py-2.5 text-center">
                                  <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                    {isEn ? "Not tracked" : "غير متتبع"}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : activeTab === "master" ? (
        /* TAB 2: SUBCONTRACTOR MASTER & MANUAL CONTRACT LINKING */
        <div className="space-y-6">
          {/* Subcontractors Master Table */}
          <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-sm font-bold text-foreground">
                {isEn ? "Subcontractors Directory" : "دليل المقاولين المسجلين"}
              </h2>
            </div>
            <table className="w-full min-w-[720px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="px-4 py-2.5 text-start font-semibold">
                    {isEn ? "Name (AR / EN)" : "الاسم (عربي / إنجليزي)"}
                  </th>
                  <th className="px-4 py-2.5 text-start font-semibold">
                    {isEn ? "CR / VAT" : "السجل التجاري / الضريبي"}
                  </th>
                  <th className="px-4 py-2.5 text-start font-semibold">
                    {isEn ? "Contact" : "التواصل"}
                  </th>
                  <th className="px-4 py-2.5 text-center font-semibold">
                    {isEn ? "Status" : "الحالة"}
                  </th>
                  {canManage ? (
                    <th className="px-4 py-2.5 text-end font-semibold">
                      {isEn ? "Action" : "إجراء"}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {subcontractors.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canManage ? 5 : 4}
                      className="px-4 py-6 text-center text-muted-foreground"
                    >
                      {isEn
                        ? "No subcontractors registered yet."
                        : "لا يوجد مقاولون مسجلون في الدليل بعد."}
                    </td>
                  </tr>
                ) : (
                  subcontractors.map((sub) => (
                    <tr
                      key={sub.id}
                      className="border-b border-border/60 last:border-b-0"
                    >
                      <td className="px-4 py-3">
                        <p className="font-bold text-foreground">{sub.name_ar}</p>
                        {sub.name_en ? (
                          <p className="text-[11px] text-muted-foreground">
                            {sub.name_en}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <p>
                          {isEn ? "CR:" : "سجل:"} {sub.cr_number ?? "—"}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {isEn ? "VAT:" : "ضريبي:"} {sub.vat_number ?? "—"}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p>{sub.contact_name ?? "—"}</p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {[sub.contact_phone, sub.contact_email]
                            .filter(Boolean)
                            .join(" • ") || "—"}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            sub.is_active
                              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200"
                              : "bg-slate-200 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300"
                          }`}
                        >
                          {sub.is_active
                            ? isEn
                              ? "Active"
                              : "نشط"
                            : isEn
                              ? "Inactive"
                              : "غير نشط"}
                        </span>
                      </td>
                      {canManage ? (
                        <td className="px-4 py-3 text-end">
                          <button
                            type="button"
                            onClick={() => openEditModal(sub)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold hover:bg-muted"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>{isEn ? "Edit" : "تعديل"}</span>
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Manual Contract Linking Table */}
          <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-sm font-bold text-foreground">
                {isEn
                  ? "Manual Contract Linking (Audited — No Auto-Matching)"
                  : "الربط اليدوي لعقود المقاولين (موثّق — بدون مطابقة تلقائية)"}
              </h2>
            </div>
            <table className="w-full min-w-[760px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="px-4 py-2.5 text-start font-semibold">
                    {isEn ? "Contract" : "العقد"}
                  </th>
                  <th className="px-4 py-2.5 text-start font-semibold">
                    {isEn ? "Contract Text Name" : "الاسم النصي بالعقد"}
                  </th>
                  <th className="px-4 py-2.5 text-start font-semibold">
                    {isEn ? "Linked Master Record" : "المقاول المربوط بالدليل"}
                  </th>
                  {canManage ? (
                    <th className="px-4 py-2.5 text-end font-semibold">
                      {isEn ? "Action" : "إجراء"}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {contracts.map((c) => {
                  const proj = projectMap.get(c.project_id);
                  const linkedSub = c.subcontractor_id
                    ? subMap.get(c.subcontractor_id)
                    : null;
                  return (
                    <tr
                      key={c.id}
                      className="border-b border-border/60 last:border-b-0"
                    >
                      <td className="px-4 py-3">
                        <Link
                          href={`/subcontracts/${c.id}`}
                          className="font-bold text-primary hover:underline dark:text-accent"
                        >
                          {c.contract_no}
                        </Link>
                        <p className="text-[11px] text-muted-foreground">
                          {proj ? `${proj.project_code} — ${proj.name}` : c.project_id}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-medium">
                        {c.subcontractor_name}
                      </td>
                      <td className="px-4 py-3">
                        {linkedSub ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200">
                            <Link2 className="h-3 w-3" />
                            <span>{linkedSub.name_ar}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-200">
                            <Unlink className="h-3 w-3" />
                            <span>{isEn ? "Unlinked" : "غير مربوط"}</span>
                          </span>
                        )}
                      </td>
                      {canManage ? (
                        <td className="px-4 py-3 text-end">
                          <button
                            type="button"
                            onClick={() => openLinkModal(c)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold hover:bg-muted"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                            <span>
                              {linkedSub
                                ? isEn
                                  ? "Change / Unlink"
                                  : "تغيير / فك"
                                : isEn
                                  ? "Link Manually"
                                  : "ربط يدوي"}
                            </span>
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === "performance" ? (
        <SubcontractorPerformanceTab
          subcontractors={subcontractors}
          scorecardRows={scorecardRows}
          evaluations={evaluations}
          contracts={contracts}
          projects={projects}
          canManage={canManage}
          canWriteEval={canWriteEval}
          canApproveEval={canApproveEval}
          isEn={isEn}
          schemaMissing={phase1bSchemaMissing}
          onNotice={setNotice}
        />
      ) : canViewPricing ? (
        <SubcontractorPricingTab
          subcontractors={subcontractors}
          scorecardRows={scorecardRows}
          priceHistory={priceHistory}
          quotes={quotes}
          projects={projects}
          isEn={isEn}
          schemaMissing={phase1bSchemaMissing}
          onNotice={setNotice}
        />
      ) : null}

      {/* Modal: Create / Edit Subcontractor */}
      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-bold text-foreground">
                {editingSub
                  ? isEn
                    ? "Edit Subcontractor"
                    : "تعديل بيانات المقاول"
                  : isEn
                    ? "New Subcontractor"
                    : "إضافة مقاول جديد"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSubcontractor} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Name (Arabic) *" : "الاسم بالعربية *"}
                  </label>
                  <input
                    type="text"
                    required
                    value={nameAr}
                    onChange={(e) => setNameAr(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Name (English)" : "الاسم بالإنجليزية"}
                  </label>
                  <input
                    type="text"
                    value={nameEn}
                    onChange={(e) => setNameEn(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "CR Number" : "رقم السجل التجاري"}
                  </label>
                  <input
                    type="text"
                    value={crNumber}
                    onChange={(e) => setCrNumber(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "VAT Number" : "الرقم الضريبي"}
                  </label>
                  <input
                    type="text"
                    value={vatNumber}
                    onChange={(e) => setVatNumber(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Contact Name" : "اسم مسؤول التواصل"}
                  </label>
                  <input
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Contact Phone" : "رقم الجوال"}
                  </label>
                  <input
                    type="text"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Email" : "البريد الإلكتروني"}
                </label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Notes" : "ملاحظات"}
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>
              {editingSub ? (
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                  />
                  <span>{isEn ? "Active" : "نشط"}</span>
                </label>
              ) : null}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-border px-4 py-2 font-semibold hover:bg-muted"
                >
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  <span>{isEn ? "Save" : "حفظ"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Modal: Manual Contract Linking */}
      {linkingContract ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-bold text-foreground">
                {isEn
                  ? `Link Contract ${linkingContract.contract_no}`
                  : `ربط العقد ${linkingContract.contract_no}`}
              </h3>
              <button
                type="button"
                onClick={() => setLinkingContract(null)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLink} className="mt-4 space-y-3 text-xs">
              <p className="text-muted-foreground">
                {isEn ? "Contract text name:" : "الاسم النصي في العقد:"}{" "}
                <strong className="text-foreground">
                  {linkingContract.subcontractor_name}
                </strong>
              </p>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Master Subcontractor" : "المقاول من الدليل"}
                </label>
                <select
                  value={selectedSubId}
                  onChange={(e) => setSelectedSubId(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                >
                  <option value="">
                    {isEn ? "— Unlinked —" : "— بدون ربط (فك الربط) —"}
                  </option>
                  {activeSubcontractors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name_ar}
                      {s.cr_number ? ` (${s.cr_number})` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn
                    ? "Audit Reason (required when changing or unlinking)"
                    : "سبب الربط / التغيير (مطلوب عند التعديل أو الفك)"}
                </label>
                <input
                  type="text"
                  value={linkReason}
                  onChange={(e) => setLinkReason(e.target.value)}
                  required={Boolean(linkingContract.subcontractor_id)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLinkingContract(null)}
                  className="rounded-xl border border-border px-4 py-2 font-semibold hover:bg-muted"
                >
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  <span>{isEn ? "Confirm Link" : "تأكيد الربط"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
