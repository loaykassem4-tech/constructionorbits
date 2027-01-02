"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Handshake,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { createSubcontractorContractAction } from "@/app/(dashboard)/subcontracts/actions";
import { EmptyState } from "@/components/EmptyState";
import { useLanguage } from "@/components/LanguageProvider";
import { formatSAR } from "@/lib/format";
import {
  getSubcontractStatusBadgeClass,
  getSubcontractStatusLabel,
  type SubcontractStatus,
  type SubcontractorContractRow,
} from "@/lib/subcontracts";

interface ProjectOption {
  id: string;
  project_code: string;
  name: string;
  status: string;
}

interface BoqOption {
  id: string;
  project_id: string;
  line_uid: string;
  item_code: string;
  title: string;
  unit: string | null;
}

interface SubcontractorDirectoryOption {
  id: string;
  name_ar: string;
  name_en: string | null;
  vat_number: string | null;
}

interface DraftLine {
  key: string;
  boq_line_uid: string;
  description: string;
  unit: string;
  contract_qty: string;
  unit_rate_sar: string;
}

function emptyLine(): DraftLine {
  return {
    key: `${Date.now()}-${Math.random()}`,
    boq_line_uid: "",
    description: "",
    unit: "m",
    contract_qty: "",
    unit_rate_sar: "",
  };
}

export function SubcontractsClient({
  contracts,
  projects,
  boqOptions,
  subcontractors = [],
  kpis,
  canWrite,
}: {
  contracts: SubcontractorContractRow[];
  projects: ProjectOption[];
  boqOptions: BoqOption[];
  subcontractors?: SubcontractorDirectoryOption[];
  kpis: {
    totalContractValue: number;
    totalCertified: number;
    totalRetentionHeld: number;
    totalAdvanceBalance: number;
  };
  canWrite: boolean;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();
  const submittingRef = useRef(false);

  const [projectFilter, setProjectFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [selectedSubId, setSelectedSubId] = useState("");
  const [subName, setSubName] = useState("");
  const [vatNo, setVatNo] = useState("");
  const [trade, setTrade] = useState("");
  const [advancePct, setAdvancePct] = useState("0");
  const [retentionPct, setRetentionPct] = useState("10");
  const [vatPct, setVatPct] = useState("15");
  const [cutoffDate, setCutoffDate] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const projectBoqs = useMemo(
    () => boqOptions.filter((b) => b.project_id === projectId),
    [boqOptions, projectId]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contracts.filter((c) => {
      if (projectFilter !== "all" && c.project_id !== projectFilter) return false;
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (
        q &&
        !c.contract_no.toLowerCase().includes(q) &&
        !c.subcontractor_name.toLowerCase().includes(q) &&
        !(c.trade_specialty ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [contracts, projectFilter, statusFilter, search]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setFormError(null);

    const parsedLines: Array<{
      boq_line_uid: string;
      description: string;
      unit: string;
      contract_qty: number;
      unit_rate_sar: number;
    }> = [];
    for (const l of lines) {
      const qty = Number(l.contract_qty);
      const rate = Number(l.unit_rate_sar);
      if (
        !l.boq_line_uid ||
        !l.description.trim() ||
        !l.unit.trim() ||
        !Number.isFinite(qty) ||
        qty <= 0 ||
        !Number.isFinite(rate) ||
        rate < 0
      ) {
        setFormError(
          isEn
            ? "Complete all contract lines with a BOQ link, positive qty, and valid rate."
            : "يرجى إكمال جميع بنود العقد مع ربطها ببند BOQ وكمية موجبة وسعر صالح."
        );
        return;
      }
      parsedLines.push({
        boq_line_uid: l.boq_line_uid,
        description: l.description.trim(),
        unit: l.unit.trim(),
        contract_qty: qty,
        unit_rate_sar: rate,
      });
    }

    const numVat = Number(vatPct);
    if (numVat > 0 && !vatNo.trim()) {
      setFormError(
        isEn
          ? "VAT registration number is required when VAT is 15%."
          : "الرقم الضريبي للمقاول مطلوب عند تطبيق ضريبة 15%."
      );
      return;
    }

    submittingRef.current = true;
    startTransition(async () => {
      try {
        const res = await createSubcontractorContractAction({
          projectId,
          subcontractorId: selectedSubId || null,
          subcontractorName: subName,
          subcontractorVatNo: vatNo || null,
          tradeSpecialty: trade || null,
          advancePct: Number(advancePct) || 0,
          retentionPct: Number(retentionPct) || 0,
          vatPct: numVat,
          cutoffDate: cutoffDate || null,
          notes: notes || null,
          lines: parsedLines,
        });
        if (!res.ok) {
          setFormError(res.message);
          return;
        }
        setOpen(false);
        setNotice({ tone: "success", message: res.message });
        if (res.id) {
          router.push(`/subcontracts/${res.id}`);
        } else {
          router.refresh();
        }
      } finally {
        submittingRef.current = false;
      }
    });
  };

  const statuses: SubcontractStatus[] = [
    "draft",
    "submitted",
    "active",
    "completed",
    "terminated",
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">
            {isEn ? "Subcontracts & IPCs" : "عقود ومستخلصات مقاولي الباطن"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEn
              ? "Manage BOQ-linked subcontracts, opening balances, variations (SVO), advances, retention, and IPCs."
              : "إدارة عقود مقاولي الباطن المرتبطة بـ BOQ، الأرصدة الافتتاحية، أوامر التغيير، الدفعات المقدمة، الضمانات، والمستخلصات."}
          </p>
        </div>

        {canWrite ? (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            <span>{isEn ? "New Subcontract" : "عقد باطن جديد"}</span>
          </button>
        ) : null}
      </div>

      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm ${
            notice.tone === "success"
              ? "border-emerald-300/70 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-300/70 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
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

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">
            {isEn ? "Total Approved Contracts" : "إجمالي العقود المعتمدة"}
          </p>
          <p className="mt-1 text-xl font-bold text-foreground tabular-nums">
            {formatSAR(kpis.totalContractValue, "0", locale)}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {isEn ? "Excludes drafts & pending" : "باستثناء المسودات وبانتظار الاعتماد"}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">
            {isEn ? "Certified (Approved/Paid)" : "المعتمد من المستخلصات"}
          </p>
          <p className="mt-1 text-xl font-bold text-primary dark:text-accent tabular-nums">
            {formatSAR(kpis.totalCertified, "0", locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">
            {isEn ? "Retention Held" : "ضمان حسن التنفيذ المحتجز"}
          </p>
          <p className="mt-1 text-xl font-bold text-foreground tabular-nums">
            {formatSAR(kpis.totalRetentionHeld, "0", locale)}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
          <p className="text-xs text-muted-foreground">
            {isEn ? "Advance Balance" : "رصيد الدفعات المقدمة"}
          </p>
          <p className="mt-1 text-xl font-bold text-amber-700 dark:text-amber-300 tabular-nums">
            {formatSAR(kpis.totalAdvanceBalance, "0", locale)}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              isEn
                ? "Search by contract #, subcontractor, or trade..."
                : "بحث برقم العقد أو المقاول أو التخصص..."
            }
            className="w-full rounded-xl border border-border bg-background py-2 ps-9 pe-3 text-xs text-foreground"
          />
        </div>
        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="all">{isEn ? "All Projects" : "جميع المشاريع"}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.project_code} — {p.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="all">{isEn ? "All Statuses" : "جميع الحالات"}</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {getSubcontractStatusLabel(s, locale)}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        {filtered.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={Handshake}
              title={isEn ? "No subcontracts found" : "لا توجد عقود مقاولي باطن"}
              description={
                isEn
                  ? "Create a draft subcontract linked to BOQ items to begin certifying IPCs."
                  : "أنشئ عقد مقاول باطن مرتبطاً ببنود جدول الكميات لبدء اعتماد المستخلصات."
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-start">{isEn ? "Contract #" : "رقم العقد"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Project" : "المشروع"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Subcontractor" : "مقاول الباطن"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Value (ex-VAT)" : "القيمة (قبل الضريبة)"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Terms" : "الشروط"}</th>
                  <th className="px-4 py-3 text-start">{isEn ? "Status" : "الحالة"}</th>
                  <th className="px-4 py-3 text-end">{isEn ? "Action" : "إجراء"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((c) => {
                  const proj = projectMap.get(c.project_id);
                  return (
                    <tr key={c.id} className="hover:bg-muted/40">
                      <td className="whitespace-nowrap px-4 py-3 font-bold tabular-nums text-foreground">
                        {c.contract_no}
                      </td>
                      <td className="px-4 py-3 text-foreground">
                        {proj ? `${proj.project_code} — ${proj.name}` : c.project_id}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{c.subcontractor_name}</p>
                        {c.trade_specialty ? (
                          <p className="text-xs text-muted-foreground">{c.trade_specialty}</p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums">
                        {formatSAR(c.contract_value_sar, "0", locale)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground tabular-nums">
                        {isEn ? "Adv" : "مقدم"} {c.advance_pct}% • {isEn ? "Ret" : "ضمان"}{" "}
                        {c.retention_pct}% • {isEn ? "VAT" : "ضريبة"} {c.vat_pct}%
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getSubcontractStatusBadgeClass(c.status)}`}
                        >
                          {getSubcontractStatusLabel(c.status, locale)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-end">
                        <Link
                          href={`/subcontracts/${c.id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                        >
                          <span>{isEn ? "Open" : "عرض"}</span>
                          <ArrowLeft className={`h-3.5 w-3.5 ${isEn ? "rotate-180" : ""}`} />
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

      {/* Create Modal */}
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <h2 className="text-lg font-bold text-foreground">
                {isEn ? "Create Subcontract" : "إنشاء عقد مقاول باطن"}
              </h2>
              <button
                type="button"
                disabled={isPending}
                onClick={() => setOpen(false)}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mt-4 space-y-4">
              {formError ? (
                <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                  {formError}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold">{isEn ? "Project" : "المشروع"}</label>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                {subcontractors.length > 0 ? (
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold">
                      {isEn
                        ? "Registered Subcontractor Directory (optional)"
                        : "اختيار من دليل المقاولين المسجلين (اختياري)"}
                    </label>
                    <select
                      value={selectedSubId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setSelectedSubId(id);
                        if (!id) return;
                        const matched = subcontractors.find((s) => s.id === id);
                        if (matched) {
                          setSubName(matched.name_ar);
                          if (matched.vat_number) {
                            setVatNo(matched.vat_number);
                          }
                        }
                      }}
                      className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                    >
                      <option value="">
                        {isEn
                          ? "— Enter a new subcontractor manually —"
                          : "— إدخال اسم مقاول جديد يدوياً —"}
                      </option>
                      {subcontractors.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name_ar}
                          {s.name_en ? ` (${s.name_en})` : ""}
                          {s.vat_number ? ` — VAT: ${s.vat_number}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <div>
                  <label className="mb-1 block text-xs font-semibold">{isEn ? "Subcontractor Name" : "اسم مقاول الباطن"}</label>
                  <input
                    type="text"
                    required
                    value={subName}
                    onChange={(e) => setSubName(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {isEn ? "VAT Number (required if 15%)" : "الرقم الضريبي (مطلوب عند 15%)"}
                  </label>
                  <input
                    type="text"
                    value={vatNo}
                    onChange={(e) => setVatNo(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">{isEn ? "Trade / Specialty" : "التخصص"}</label>
                  <input
                    type="text"
                    value={trade}
                    onChange={(e) => setTrade(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold">{isEn ? "Advance %" : "مقدم %"}</label>
                    <input type="number" min="0" max="50" step="0.01" value={advancePct} onChange={(e) => setAdvancePct(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold">{isEn ? "Retention %" : "ضمان %"}</label>
                    <input type="number" min="0" max="20" step="0.01" value={retentionPct} onChange={(e) => setRetentionPct(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold">{isEn ? "VAT %" : "ضريبة %"}</label>
                    <select value={vatPct} onChange={(e) => setVatPct(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums">
                      <option value="15">15%</option>
                      <option value="0">0%</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {isEn ? "Opening Cut-off Date (optional)" : "تاريخ قطع الأرصدة الافتتاحية (اختياري)"}
                  </label>
                  <input type="date" value={cutoffDate} onChange={(e) => setCutoffDate(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">{isEn ? "BOQ-Linked Contract Lines" : "بنود العقد المرتبطة بـ BOQ"}</h3>
                  <button
                    type="button"
                    onClick={() => setLines((prev) => [...prev, emptyLine()])}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/60 px-3 py-1.5 text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isEn ? "Add Line" : "إضافة بند"}</span>
                  </button>
                </div>

                {lines.map((line, idx) => (
                  <div key={line.key} className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-12">
                    <div className="sm:col-span-4">
                      <select
                        value={line.boq_line_uid}
                        onChange={(e) => {
                          const uid = e.target.value;
                          const matched = projectBoqs.find((b) => b.line_uid === uid);
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? {
                                    ...l,
                                    boq_line_uid: uid,
                                    description: l.description || matched?.title || "",
                                    unit: matched?.unit || l.unit,
                                  }
                                : l
                            )
                          );
                        }}
                        required
                        className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs"
                      >
                        <option value="">{isEn ? "Select BOQ line..." : "اختر بند BOQ..."}</option>
                        {projectBoqs.map((b) => (
                          <option key={b.line_uid} value={b.line_uid}>
                            {b.item_code} — {b.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <input type="text" placeholder={isEn ? "Description" : "الوصف"} value={line.description} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, description: e.target.value } : l)))} required className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs" />
                    </div>
                    <div className="sm:col-span-1">
                      <input type="text" placeholder={isEn ? "Unit" : "الوحدة"} value={line.unit} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unit: e.target.value } : l)))} required className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs" />
                    </div>
                    <div className="sm:col-span-2">
                      <input type="number" step="any" min="0.0001" placeholder={isEn ? "Qty" : "الكمية"} value={line.contract_qty} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, contract_qty: e.target.value } : l)))} required className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs tabular-nums" />
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-1">
                      <input type="number" step="any" min="0" placeholder={isEn ? "Rate" : "الفئة"} value={line.unit_rate_sar} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unit_rate_sar: e.target.value } : l)))} required className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs tabular-nums" />
                      {lines.length > 1 ? (
                        <button type="button" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))} className="rounded-lg p-1.5 text-danger hover:bg-danger/10">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder={isEn ? "Notes (optional)" : "ملاحظات (اختياري)"} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />

              <div className="flex justify-end gap-2">
                <button type="button" disabled={isPending} onClick={() => setOpen(false)} className="rounded-xl border border-border px-4 py-2 text-xs font-semibold">
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button type="submit" disabled={isPending} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60">
                  {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  <span>{isEn ? "Create Draft Contract" : "حفظ مسودة العقد"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
