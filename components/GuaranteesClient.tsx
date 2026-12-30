"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Building2,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { createGuaranteeInsuranceAction } from "@/app/(dashboard)/guarantees/actions";
import { useLanguage } from "@/components/LanguageProvider";
import { formatRiyadhDate, formatSAR } from "@/lib/format";
import {
  GUARANTEE_CATEGORIES_BY_TYPE,
  canonicalizeInstitution,
  computeGuaranteeKpis,
  computeGuaranteeStatus,
  getGuaranteeCategoryLabel,
  getGuaranteeDirectionLabel,
  getGuaranteeStatusBadgeClass,
  getGuaranteeStatusLabel,
  getInstitutionDisplayLabel,
  getInstitutionsForType,
  getRecordTypeLabel,
  type GuaranteeCategory,
  type GuaranteeComputedStatus,
  type GuaranteeDirection,
  type GuaranteeInsuranceRow,
  type GuaranteeRecordType,
} from "@/lib/guarantees";

export interface GuaranteeProjectOption {
  id: string;
  project_code: string;
  name: string;
}

export interface GuaranteeSubcontractOption {
  id: string;
  project_id: string;
  contract_no: string;
  subcontractor_name: string;
}

export function GuaranteesClient({
  rows,
  loadError,
  projects,
  subcontracts,
  canManageProject,
  canManageCompany,
  todayIso,
}: {
  rows: GuaranteeInsuranceRow[];
  loadError?: string;
  projects: GuaranteeProjectOption[];
  subcontracts: GuaranteeSubcontractOption[];
  canManageProject: boolean;
  canManageCompany: boolean;
  todayIso: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useLanguage();
  const isEn = locale === "en";

  const [scopeFilter, setScopeFilter] = useState<string>(
    searchParams.get("scope") ?? "all"
  );
  const [typeFilter, setTypeFilter] = useState<string>(
    searchParams.get("record_type") ?? "all"
  );
  const [directionFilter, setDirectionFilter] = useState<string>(
    searchParams.get("direction") ?? "all"
  );
  const [statusFilter, setStatusFilter] = useState<string>(
    searchParams.get("status") ?? "all"
  );
  const [projectFilter, setProjectFilter] = useState<string>(
    searchParams.get("project_id") ?? "all"
  );
  const [searchQuery, setSearchQuery] = useState<string>(
    searchParams.get("q") ?? ""
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const submittingRef = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [recordType, setRecordType] =
    useState<GuaranteeRecordType>("bank_guarantee");
  const [category, setCategory] =
    useState<GuaranteeCategory>("performance_bond");
  const [direction, setDirection] =
    useState<GuaranteeDirection>("issued_to_client");
  const [isCompanyScope, setIsCompanyScope] = useState(false);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [subcontractId, setSubcontractId] = useState("");
  const [counterpartyName, setCounterpartyName] = useState("");
  const [referenceNo, setReferenceNo] = useState("");
  const [institutionChoice, setInstitutionChoice] = useState(
    getInstitutionsForType("bank_guarantee")[0].value
  );
  const [institutionOther, setInstitutionOther] = useState("");
  const [amountSar, setAmountSar] = useState("");
  const [premiumSar, setPremiumSar] = useState("");
  const [issueDate, setIssueDate] = useState(todayIso);
  const [expiryDate, setExpiryDate] = useState(todayIso);
  const [notes, setNotes] = useState("");

  const projectMap = useMemo(() => {
    const m = new Map<string, GuaranteeProjectOption>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);

  const kpis = useMemo(
    () => computeGuaranteeKpis(rows, todayIso),
    [rows, todayIso]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (scopeFilter === "company" && row.project_id !== null) return false;
      if (scopeFilter === "project" && row.project_id === null) return false;
      if (typeFilter !== "all" && row.record_type !== typeFilter) return false;
      if (directionFilter !== "all" && row.direction !== directionFilter) {
        return false;
      }
      if (projectFilter !== "all" && row.project_id !== projectFilter) {
        return false;
      }
      const computed = computeGuaranteeStatus(
        row.status,
        row.expiry_date,
        todayIso
      );
      if (statusFilter !== "all" && computed.status !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = [
          row.reference_no,
          row.counterparty_name ?? "",
          row.issuing_institution,
          row.project_id ? projectMap.get(row.project_id)?.name ?? "" : "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    rows,
    scopeFilter,
    typeFilter,
    directionFilter,
    statusFilter,
    projectFilter,
    searchQuery,
    todayIso,
    projectMap,
  ]);

  const projectSubcontracts = useMemo(
    () => subcontracts.filter((s) => s.project_id === projectId),
    [subcontracts, projectId]
  );

  const institutionOptions = getInstitutionsForType(recordType);
  const categoryOptions = GUARANTEE_CATEGORIES_BY_TYPE[recordType];

  const handleRecordTypeChange = (next: GuaranteeRecordType) => {
    setRecordType(next);
    setCategory(GUARANTEE_CATEGORIES_BY_TYPE[next][0]);
    setInstitutionChoice(getInstitutionsForType(next)[0].value);
    setInstitutionOther("");
    if (next === "bank_guarantee") {
      setIsCompanyScope(false);
    } else {
      setSubcontractId("");
    }
  };

  const handleCreate = () => {
    if (submittingRef.current) return;
    setFormError(null);

    const rawInst =
      institutionChoice === "__other__" ? institutionOther : institutionChoice;
    const canonicalInst = canonicalizeInstitution(rawInst, recordType);
    if (!canonicalInst) {
      setFormError(
        isEn ? "Issuing institution is required." : "جهة الإصدار مطلوبة."
      );
      return;
    }
    if (!referenceNo.trim()) {
      setFormError(
        isEn ? "Reference number is required." : "رقم المرجع مطلوب."
      );
      return;
    }
    const amt = Number(amountSar);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormError(
        isEn
          ? "Amount must be greater than zero."
          : "المبلغ يجب أن يكون أكبر من صفر."
      );
      return;
    }
    if (recordType === "bank_guarantee" && !counterpartyName.trim()) {
      setFormError(
        isEn
          ? "Counterparty name is required for bank guarantees."
          : "اسم الطرف المقابل مطلوب للضمانات البنكية."
      );
      return;
    }
    if (!isCompanyScope && !projectId) {
      setFormError(
        isEn ? "Please select a project." : "يرجى اختيار المشروع."
      );
      return;
    }
    if (expiryDate < issueDate) {
      setFormError(
        isEn
          ? "Expiry date cannot be earlier than issue date."
          : "تاريخ الانتهاء لا يمكن أن يكون قبل تاريخ الإصدار."
      );
      return;
    }

    submittingRef.current = true;
    startTransition(async () => {
      try {
        const res = await createGuaranteeInsuranceAction({
          recordType,
          category,
          direction: recordType === "bank_guarantee" ? direction : null,
          projectId:
            recordType === "insurance" && isCompanyScope ? null : projectId,
          subcontractId:
            recordType === "bank_guarantee" &&
            direction === "received_from_subcontractor" &&
            subcontractId
              ? subcontractId
              : null,
          counterpartyName: counterpartyName.trim() || null,
          referenceNo: referenceNo.trim(),
          issuingInstitution: canonicalInst,
          amountSar: amt,
          premiumSar:
            recordType === "insurance" && premiumSar.trim() !== ""
              ? Number(premiumSar)
              : null,
          issueDate,
          expiryDate,
          notes: notes.trim() || null,
        });
        if (!res.ok) {
          setFormError(res.message);
          return;
        }
        setCreateOpen(false);
        setReferenceNo("");
        setCounterpartyName("");
        setAmountSar("");
        setPremiumSar("");
        setNotes("");
        router.refresh();
      } finally {
        submittingRef.current = false;
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {isEn
              ? "Bank Guarantees & Insurance"
              : "الضمانات البنكية والتأمين"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEn
              ? "Track issued/received guarantees, project and company insurance policies, renewals, and expiry alerts."
              : "متابعة الضمانات الصادرة والمستلمة ووثائق تأمين المشاريع والشركة والتجديدات وتنبيهات الانتهاء."}
          </p>
        </div>

        {canManageProject || canManageCompany ? (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setCreateOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs transition-colors hover:opacity-90"
          >
            <Plus className="h-4 w-4" />
            <span>{isEn ? "New Record" : "سجل جديد"}</span>
          </button>
        ) : null}
      </div>

      {loadError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-bold">
              {isEn
                ? "Unable to load guarantees & insurance"
                : "تعذّر تحميل بيانات الضمانات والتأمين"}
            </p>
            <p className="mt-0.5 text-xs opacity-90">{loadError}</p>
          </div>
        </div>
      ) : (
        <>
          {/* Separate KPIs (NEVER summed together) */}
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-semibold text-muted-foreground">
                {isEn ? "Issued to Clients" : "ضمانات صادرة للعملاء"}
              </p>
              <p className="mt-2 text-lg font-bold tabular-nums text-foreground">
                {formatSAR(kpis.issuedToClientSar, "0", locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-semibold text-muted-foreground">
                {isEn ? "Held from Subcontractors" : "ضمانات مستلمة من المقاولين"}
              </p>
              <p className="mt-2 text-lg font-bold tabular-nums text-foreground">
                {formatSAR(kpis.receivedFromSubSar, "0", locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-semibold text-muted-foreground">
                {isEn ? "Insurance Cover" : "تغطية التأمين السارية"}
              </p>
              <p className="mt-2 text-lg font-bold tabular-nums text-foreground">
                {formatSAR(kpis.insuranceCoverSar, "0", locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-amber-300/70 bg-amber-50/60 p-4 shadow-xs dark:border-amber-500/30 dark:bg-amber-500/10">
              <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                {isEn ? "Expiring Soon (≤60d)" : "قريبة الانتهاء (≤60 يوم)"}
              </p>
              <p className="mt-2 text-2xl font-bold tabular-nums text-amber-950 dark:text-amber-100">
                {kpis.expiringSoonCount}
              </p>
            </div>
            <div className="rounded-2xl border border-red-300/70 bg-red-50/60 p-4 shadow-xs dark:border-red-500/30 dark:bg-red-500/10">
              <p className="text-xs font-semibold text-red-900 dark:text-red-200">
                {isEn ? "Expired (Active)" : "منتهية (نشطة)"}
              </p>
              <p className="mt-2 text-2xl font-bold tabular-nums text-red-950 dark:text-red-100">
                {kpis.expiredCount}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
              <p className="text-xs font-semibold text-muted-foreground">
                {isEn ? "Active Company Policies" : "وثائق شركة سارية"}
              </p>
              <p className="mt-2 text-2xl font-bold tabular-nums text-foreground">
                {kpis.activeCompanyPoliciesCount}
              </p>
            </div>
          </section>

          {/* Filters */}
          <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-border bg-card p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-6">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute top-2.5 start-3 h-4 w-4 text-muted-foreground" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isEn
                    ? "Search ref, counterparty, institution..."
                    : "بحث برقم المرجع أو الطرف أو الجهة..."
                }
                className="w-full rounded-xl border border-border bg-background py-2 pe-3 ps-9 text-xs text-foreground"
              />
            </div>
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value)}
              aria-label={isEn ? "Scope" : "النطاق"}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              <option value="all">{isEn ? "All Scopes" : "كل النطاقات"}</option>
              <option value="project">{isEn ? "Project" : "مشروع"}</option>
              <option value="company">{isEn ? "Company-wide" : "على مستوى الشركة"}</option>
            </select>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label={isEn ? "Record Type" : "النوع"}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              <option value="all">{isEn ? "All Types" : "كل الأنواع"}</option>
              <option value="bank_guarantee">{isEn ? "Bank Guarantee" : "ضمان بنكي"}</option>
              <option value="insurance">{isEn ? "Insurance Policy" : "وثيقة تأمين"}</option>
            </select>
            <select
              value={directionFilter}
              onChange={(e) => setDirectionFilter(e.target.value)}
              aria-label={isEn ? "Direction" : "الاتجاه"}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              <option value="all">{isEn ? "All Directions" : "كل الاتجاهات"}</option>
              <option value="issued_to_client">{isEn ? "Issued to Client" : "صادر للعميل"}</option>
              <option value="received_from_subcontractor">{isEn ? "From Subcontractor" : "من مقاول باطن"}</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label={isEn ? "Status" : "الحالة"}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
            >
              <option value="all">{isEn ? "All Statuses" : "كل الحالات"}</option>
              {(
                [
                  "active",
                  "expiring_soon",
                  "expired",
                  "released",
                  "claimed",
                  "cancelled",
                  "superseded",
                ] as GuaranteeComputedStatus[]
              ).map((s) => (
                <option key={s} value={s}>
                  {getGuaranteeStatusLabel(s, locale)}
                </option>
              ))}
            </select>
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              aria-label={isEn ? "Project" : "المشروع"}
              className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground sm:col-span-2 lg:col-span-2"
            >
              <option value="all">{isEn ? "All Projects" : "كل المشاريع"}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_code} — {p.name}
                </option>
              ))}
            </select>
          </div>

          {/* Table */}
          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            {filteredRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                <ShieldCheck className="h-10 w-10 text-muted-foreground/60" />
                <p className="mt-3 text-sm font-semibold text-foreground">
                  {isEn
                    ? "No matching guarantees or policies"
                    : "لا توجد ضمانات أو وثائق مطابقة"}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] border-collapse text-start text-xs">
                  <thead className="border-b border-border bg-muted/60 font-semibold text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 text-start">{isEn ? "Reference" : "المرجع"}</th>
                      <th className="px-4 py-3 text-start">{isEn ? "Type / Category" : "النوع / التصنيف"}</th>
                      <th className="px-4 py-3 text-start">{isEn ? "Scope / Project" : "النطاق / المشروع"}</th>
                      <th className="px-4 py-3 text-start">{isEn ? "Institution" : "الجهة المصدرة"}</th>
                      <th className="px-4 py-3 text-start">{isEn ? "Amount" : "المبلغ"}</th>
                      <th className="px-4 py-3 text-start">{isEn ? "Expiry" : "الانتهاء"}</th>
                      <th className="px-4 py-3 text-start">{isEn ? "Status" : "الحالة"}</th>
                      <th className="px-4 py-3 text-end">{isEn ? "Open" : "عرض"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredRows.map((row) => {
                      const computed = computeGuaranteeStatus(
                        row.status,
                        row.expiry_date,
                        todayIso
                      );
                      const proj = row.project_id
                        ? projectMap.get(row.project_id)
                        : undefined;
                      return (
                        <tr key={row.id} className="hover:bg-muted/40">
                          <td className="px-4 py-3 font-bold tabular-nums text-foreground">
                            {row.reference_no}
                            {row.counterparty_name ? (
                              <p className="mt-0.5 text-[11px] font-normal text-muted-foreground">
                                {row.counterparty_name}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-foreground">
                              {getRecordTypeLabel(row.record_type, locale)}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {getGuaranteeCategoryLabel(row.category, locale)}
                              {row.direction
                                ? ` • ${getGuaranteeDirectionLabel(row.direction, locale)}`
                                : ""}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            {row.project_id === null ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-900 ring-1 ring-inset ring-indigo-300 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30">
                                <Building2 className="h-3 w-3" />
                                {isEn ? "Company-wide" : "على مستوى الشركة"}
                              </span>
                            ) : (
                              <span className="text-foreground">
                                {proj
                                  ? `${proj.project_code} — ${proj.name}`
                                  : row.project_id}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-foreground">
                            {getInstitutionDisplayLabel(
                              row.issuing_institution,
                              row.record_type,
                              locale
                            )}
                          </td>
                          <td className="px-4 py-3 font-semibold tabular-nums text-foreground">
                            {formatSAR(row.amount_sar, "0", locale)}
                          </td>
                          <td className="px-4 py-3 tabular-nums">
                            <p className="text-foreground">
                              {formatRiyadhDate(row.expiry_date, undefined, locale)}
                            </p>
                            {row.status === "active" &&
                            computed.daysRemaining !== null ? (
                              <p
                                className={`text-[10px] font-semibold ${
                                  computed.daysRemaining < 0
                                    ? "text-danger"
                                    : computed.daysRemaining <= 30
                                      ? "text-warning"
                                      : "text-muted-foreground"
                                }`}
                              >
                                {computed.daysRemaining < 0
                                  ? isEn
                                    ? `${Math.abs(computed.daysRemaining)}d overdue`
                                    : `متأخر ${Math.abs(computed.daysRemaining)} يوم`
                                  : isEn
                                    ? `${computed.daysRemaining}d left`
                                    : `متبقي ${computed.daysRemaining} يوم`}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getGuaranteeStatusBadgeClass(computed.status)}`}
                            >
                              {getGuaranteeStatusLabel(computed.status, locale)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-end">
                            <Link
                              href={`/guarantees/${row.id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-semibold text-foreground hover:bg-muted"
                            >
                              <span>{isEn ? "View" : "عرض"}</span>
                              <ArrowLeft
                                className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`}
                              />
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Create Modal */}
      {createOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-base font-bold text-foreground">
                {isEn
                  ? "New Guarantee / Insurance Policy"
                  : "إضافة ضمان بنكي / وثيقة تأمين"}
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError ? (
              <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{formError}</span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Record Type" : "نوع السجل"}
                </label>
                <select
                  value={recordType}
                  onChange={(e) =>
                    handleRecordTypeChange(e.target.value as GuaranteeRecordType)
                  }
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                >
                  <option value="bank_guarantee">
                    {isEn ? "Bank Guarantee" : "ضمان بنكي"}
                  </option>
                  <option value="insurance">
                    {isEn ? "Insurance Policy" : "وثيقة تأمين"}
                  </option>
                </select>
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Category" : "التصنيف"}
                </label>
                <select
                  value={category}
                  onChange={(e) =>
                    setCategory(e.target.value as GuaranteeCategory)
                  }
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                >
                  {categoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {getGuaranteeCategoryLabel(c, locale)}
                    </option>
                  ))}
                </select>
              </div>

              {recordType === "bank_guarantee" ? (
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Direction" : "الاتجاه"}
                  </label>
                  <select
                    value={direction}
                    onChange={(e) => {
                      setDirection(e.target.value as GuaranteeDirection);
                      setSubcontractId("");
                    }}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="issued_to_client">
                      {isEn ? "Issued to Client" : "صادر للعميل"}
                    </option>
                    <option value="received_from_subcontractor">
                      {isEn
                        ? "Received from Subcontractor"
                        : "مستلم من مقاول باطن"}
                    </option>
                  </select>
                </div>
              ) : null}

              {recordType === "insurance" && canManageCompany ? (
                <div className="flex items-end pb-1">
                  <label className="inline-flex items-center gap-2 font-semibold">
                    <input
                      type="checkbox"
                      checked={isCompanyScope}
                      onChange={(e) => setIsCompanyScope(e.target.checked)}
                    />
                    <span>
                      {isEn
                        ? "Company-wide policy (no project)"
                        : "وثيقة على مستوى الشركة (بدون مشروع)"}
                    </span>
                  </label>
                </div>
              ) : null}

              {!(recordType === "insurance" && isCompanyScope) ? (
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Project" : "المشروع"}
                  </label>
                  <select
                    value={projectId}
                    onChange={(e) => {
                      setProjectId(e.target.value);
                      setSubcontractId("");
                    }}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {recordType === "bank_guarantee" &&
              direction === "received_from_subcontractor" ? (
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Subcontract (Optional)" : "عقد الباطن (اختياري)"}
                  </label>
                  <select
                    value={subcontractId}
                    onChange={(e) => setSubcontractId(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="">{isEn ? "None" : "بدون ربط"}</option>
                    {projectSubcontracts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.contract_no} — {s.subcontractor_name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div>
                <label className="mb-1 block font-semibold">
                  {recordType === "bank_guarantee"
                    ? isEn
                      ? "Counterparty (Required)"
                      : "الطرف المقابل (إلزامي)"
                    : isEn
                      ? "Counterparty (Optional)"
                      : "الطرف المقابل (اختياري)"}
                </label>
                <input
                  type="text"
                  value={counterpartyName}
                  onChange={(e) => setCounterpartyName(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Reference No." : "رقم المرجع"}
                </label>
                <input
                  type="text"
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Issuing Institution" : "جهة الإصدار"}
                </label>
                <select
                  value={institutionChoice}
                  onChange={(e) => setInstitutionChoice(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                >
                  {institutionOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {isEn ? opt.labelEn : opt.labelAr}
                    </option>
                  ))}
                  <option value="__other__">
                    {isEn ? "Other" : "أخرى"}
                  </option>
                </select>
              </div>

              {institutionChoice === "__other__" ? (
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Institution Name" : "اسم الجهة"}
                  </label>
                  <input
                    type="text"
                    value={institutionOther}
                    onChange={(e) => setInstitutionOther(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
              ) : null}

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Amount / Cover (SAR)" : "المبلغ / التغطية (ر.س)"}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amountSar}
                  onChange={(e) => setAmountSar(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums"
                />
              </div>

              {recordType === "insurance" ? (
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn
                      ? "Premium (SAR, info only)"
                      : "قسط التأمين (ر.س، معلوماتي)"}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={premiumSar}
                    onChange={(e) => setPremiumSar(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums"
                  />
                </div>
              ) : null}

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Issue Date" : "تاريخ الإصدار"}
                </label>
                <input
                  type="date"
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Expiry Date" : "تاريخ الانتهاء"}
                </label>
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div className="sm:col-span-2">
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
            </div>

            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold"
              >
                {isEn ? "Cancel" : "إلغاء"}
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={handleCreate}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
              >
                {isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : null}
                <span>{isEn ? "Save" : "حفظ"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
