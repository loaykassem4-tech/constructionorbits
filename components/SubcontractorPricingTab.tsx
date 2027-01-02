"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  Edit3,
  Info,
  Loader2,
  Plus,
  Scale,
  Search,
  ShieldAlert,
  Star,
  X,
} from "lucide-react";
import {
  archiveSubcontractorQuoteAction,
  createSubcontractorQuoteAction,
  updateSubcontractorQuoteAction,
} from "@/app/(dashboard)/subcontractors/actions";
import { formatSAR } from "@/lib/format";
import {
  computeBestValuePreview,
  getClassificationBadgeClass,
  getClassificationLabel,
  getQuoteStatusLabel,
  type SubcontractorPriceHistoryRow,
  type SubcontractorQuoteRow,
  type SubcontractorQuoteStatus,
  type SubcontractorScorecardRow,
} from "@/lib/subcontracts";
import type { SubcontractorRow } from "@/lib/subcontractor-ledger";

interface ProjectOption {
  id: string;
  project_code: string;
  name: string;
}

export function SubcontractorPricingTab({
  subcontractors,
  scorecardRows,
  priceHistory,
  quotes,
  projects,
  isEn,
  schemaMissing,
  onNotice,
}: {
  subcontractors: SubcontractorRow[];
  scorecardRows: SubcontractorScorecardRow[];
  priceHistory: SubcontractorPriceHistoryRow[];
  quotes: SubcontractorQuoteRow[];
  projects: ProjectOption[];
  isEn: boolean;
  schemaMissing: boolean;
  onNotice: (notice: { tone: "success" | "error"; message: string }) => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Price history filters
  const [disciplineFilter, setDisciplineFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [subFilter, setSubFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"" | "contract" | "quote">("");
  const [searchQuery, setSearchQuery] = useState("");

  // Comparison matrix state (2 to 4 subcontractors)
  const [cmpDiscipline, setCmpDiscipline] = useState("");
  const [cmpUnit, setCmpUnit] = useState("");
  const [cmpSearch, setCmpSearch] = useState("");
  const [selectedSubIds, setSelectedSubIds] = useState<string[]>([]);

  // Quote modal state
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [editingQuote, setEditingQuote] = useState<SubcontractorQuoteRow | null>(null);
  const [qSubId, setQSubId] = useState("");
  const [qProjectId, setQProjectId] = useState("");
  const [qDiscipline, setQDiscipline] = useState("");
  const [qDesc, setQDesc] = useState("");
  const [qUnit, setQUnit] = useState("");
  const [qRate, setQRate] = useState("");
  const [qDate, setQDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [qValidUntil, setQValidUntil] = useState("");
  const [qAdvancePct, setQAdvancePct] = useState("0");
  const [qRetentionPct, setQRetentionPct] = useState("10");
  const [qPaymentTerms, setQPaymentTerms] = useState("30");
  const [qRef, setQRef] = useState("");
  const [qNotes, setQNotes] = useState("");
  const [qStatus, setQStatus] =
    useState<Exclude<SubcontractorQuoteStatus, "archived">>("active");

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );
  const scorecardMap = useMemo(
    () => new Map(scorecardRows.map((s) => [s.subcontractor_id, s])),
    [scorecardRows]
  );
  const quoteMap = useMemo(
    () => new Map(quotes.map((q) => [q.id, q])),
    [quotes]
  );

  const disciplines = useMemo(() => {
    const set = new Set<string>();
    for (const r of priceHistory) {
      if (r.discipline.trim()) set.add(r.discipline.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "ar"));
  }, [priceHistory]);

  const units = useMemo(() => {
    const set = new Set<string>();
    for (const r of priceHistory) {
      if (r.unit.trim()) set.add(r.unit.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "ar"));
  }, [priceHistory]);

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return priceHistory.filter((r) => {
      if (disciplineFilter && r.discipline !== disciplineFilter) return false;
      if (projectFilter && r.project_id !== projectFilter) return false;
      if (subFilter && r.subcontractor_id !== subFilter) return false;
      if (sourceFilter && r.source_type !== sourceFilter) return false;
      if (q) {
        const hay = [
          r.subcontractor_name,
          r.discipline,
          r.item_description,
          r.unit,
          r.reference_no ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [priceHistory, disciplineFilter, projectFilter, subFilter, sourceFilter, searchQuery]);

  // Comparison candidates matching filters
  const comparisonRows = useMemo(() => {
    const q = cmpSearch.trim().toLowerCase();
    return priceHistory.filter((r) => {
      if (cmpDiscipline && r.discipline !== cmpDiscipline) return false;
      if (cmpUnit && r.unit !== cmpUnit) return false;
      if (q) {
        const hay = [r.item_description, r.discipline, r.subcontractor_name]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [priceHistory, cmpDiscipline, cmpUnit, cmpSearch]);

  // Latest rate per selected subcontractor matching comparison filter
  const comparisonMatrix = useMemo(() => {
    return selectedSubIds.slice(0, 4).map((sid) => {
      const card = scorecardMap.get(sid) ?? null;
      const matches = comparisonRows
        .filter((r) => r.subcontractor_id === sid)
        .sort((a, b) => b.price_date.localeCompare(a.price_date));
      const latest = matches[0] ?? null;
      return {
        subcontractorId: sid,
        scorecard: card,
        latestPrice: latest,
      };
    });
  }, [selectedSubIds, scorecardMap, comparisonRows]);

  // Indicative Best Value Preview (ONLY when >= 2 share the exact same unit)
  const bestValuePreview = useMemo(() => {
    const candidates = comparisonMatrix
      .filter((m) => m.latestPrice !== null)
      .map((m) => ({
        subcontractorId: m.subcontractorId,
        unit: m.latestPrice!.unit,
        unitRateSar: m.latestPrice!.unit_rate_sar,
        avgOverallScore: m.scorecard?.avg_overall_score ?? null,
      }));
    return computeBestValuePreview(candidates);
  }, [comparisonMatrix]);

  const toggleSelectedSub = (sid: string) => {
    setSelectedSubIds((prev) => {
      if (prev.includes(sid)) {
        return prev.filter((id) => id !== sid);
      }
      if (prev.length >= 4) return prev;
      return [...prev, sid];
    });
  };

  const openCreateQuote = () => {
    setEditingQuote(null);
    setQSubId("");
    setQProjectId("");
    setQDiscipline("");
    setQDesc("");
    setQUnit("");
    setQRate("");
    setQDate(new Date().toISOString().slice(0, 10));
    setQValidUntil("");
    setQAdvancePct("0");
    setQRetentionPct("10");
    setQPaymentTerms("30");
    setQRef("");
    setQNotes("");
    setQStatus("active");
    setQuoteModalOpen(true);
  };

  const openEditQuote = (q: SubcontractorQuoteRow) => {
    setEditingQuote(q);
    setQSubId(q.subcontractor_id);
    setQProjectId(q.project_id ?? "");
    setQDiscipline(q.discipline);
    setQDesc(q.item_description);
    setQUnit(q.unit);
    setQRate(String(q.unit_rate_sar));
    setQDate(q.quote_date);
    setQValidUntil(q.valid_until ?? "");
    setQAdvancePct(String(q.advance_pct));
    setQRetentionPct(String(q.retention_pct));
    setQPaymentTerms(q.payment_terms_days !== null ? String(q.payment_terms_days) : "");
    setQRef(q.quote_ref ?? "");
    setQNotes(q.notes ?? "");
    setQStatus(q.status === "archived" ? "active" : q.status);
    setQuoteModalOpen(true);
  };

  const handleSaveQuote = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      const res = editingQuote
        ? await updateSubcontractorQuoteAction({
            quoteId: editingQuote.id,
            projectId: qProjectId || null,
            discipline: qDiscipline,
            itemDescription: qDesc,
            unit: qUnit,
            unitRateSar: qRate,
            quoteDate: qDate,
            validUntil: qValidUntil || null,
            advancePct: qAdvancePct,
            retentionPct: qRetentionPct,
            paymentTermsDays: qPaymentTerms || null,
            quoteRef: qRef,
            notes: qNotes,
            status: qStatus,
          })
        : await createSubcontractorQuoteAction({
            subcontractorId: qSubId,
            projectId: qProjectId || null,
            discipline: qDiscipline,
            itemDescription: qDesc,
            unit: qUnit,
            unitRateSar: qRate,
            quoteDate: qDate,
            validUntil: qValidUntil || null,
            advancePct: qAdvancePct,
            retentionPct: qRetentionPct,
            paymentTermsDays: qPaymentTerms || null,
            quoteRef: qRef,
            notes: qNotes,
            status: qStatus,
          });
      onNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) {
        setQuoteModalOpen(false);
        router.refresh();
      }
    });
  };

  const handleArchiveQuote = (quoteId: string) => {
    startTransition(async () => {
      const res = await archiveSubcontractorQuoteAction({ quoteId });
      onNotice({ tone: res.ok ? "success" : "error", message: res.message });
      if (res.ok) router.refresh();
    });
  };

  if (schemaMissing) {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
        <div>
          <p className="font-bold">
            {isEn
              ? "Migration 000027 not applied yet"
              : "لم يتم تطبيق الترحيل 000027 بعد"}
          </p>
          <p className="mt-1 text-xs opacity-90">
            {isEn
              ? "Apply supabase/migrations/20261230000027_subcontractor_performance_and_pricing.sql to enable price history and comparison."
              : "يرجى تطبيق ملف الترحيل 20261230000027_subcontractor_performance_and_pricing.sql لتفعيل سجل الأسعار والمقارنة."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* SECTION 1: Price History & Quotes */}
      <div className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-foreground">
              {isEn
                ? "Price History & Subcontractor Quotes"
                : "سجل الأسعار وعروض أسعار المقاولين"}
            </h2>
            <p className="text-[11px] text-muted-foreground">
              {isEn
                ? "Combines approved linked contract unit rates (ex-VAT) and active/non-archived quotes."
                : "يدمج أسعار البنود من العقود المعتمدة المربوطة وعروض الأسعار غير المؤرشفة (صافي قبل الضريبة)."}
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateQuote}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            <span>{isEn ? "+ Record Quote" : "+ تسجيل عرض سعر"}</span>
          </button>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              {isEn ? "Search" : "بحث نصي"}
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isEn ? "Item, ref, subcontractor..." : "البند، المرجع، المقاول..."}
                className="w-full rounded-xl border border-border bg-background py-2 pe-3 ps-8 text-xs"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              {isEn ? "Discipline" : "التخصص"}
            </label>
            <select
              value={disciplineFilter}
              onChange={(e) => setDisciplineFilter(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
            >
              <option value="">{isEn ? "All" : "الكل"}</option>
              {disciplines.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              {isEn ? "Project" : "المشروع"}
            </label>
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
            >
              <option value="">{isEn ? "All" : "الكل"}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_code} — {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              {isEn ? "Subcontractor" : "المقاول"}
            </label>
            <select
              value={subFilter}
              onChange={(e) => setSubFilter(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
            >
              <option value="">{isEn ? "All" : "الكل"}</option>
              {subcontractors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name_ar}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              {isEn ? "Source" : "المصدر"}
            </label>
            <select
              value={sourceFilter}
              onChange={(e) =>
                setSourceFilter(e.target.value as "" | "contract" | "quote")
              }
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
            >
              <option value="">{isEn ? "All" : "الكل"}</option>
              <option value="contract">{isEn ? "Contract" : "عقد معتمد"}</option>
              <option value="quote">{isEn ? "Quote" : "عرض سعر"}</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto pt-2">
          <table className="w-full min-w-[960px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                <th className="px-3 py-2 text-start font-semibold">
                  {isEn ? "Source / Ref" : "المصدر / المرجع"}
                </th>
                <th className="px-3 py-2 text-start font-semibold">
                  {isEn ? "Subcontractor" : "المقاول"}
                </th>
                <th className="px-3 py-2 text-start font-semibold">
                  {isEn ? "Discipline / Item" : "التخصص / البند"}
                </th>
                <th className="px-3 py-2 text-center font-semibold">
                  {isEn ? "Unit" : "الوحدة"}
                </th>
                <th className="px-3 py-2 text-end font-semibold">
                  {isEn ? "Net Rate (SAR)" : "الفئة الصافية (ر.س)"}
                </th>
                <th className="px-3 py-2 text-center font-semibold">
                  {isEn ? "Terms" : "الشروط"}
                </th>
                <th className="px-3 py-2 text-center font-semibold">
                  {isEn ? "Date" : "التاريخ"}
                </th>
                <th className="px-3 py-2 text-end font-semibold">
                  {isEn ? "Action" : "إجراء"}
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredHistory.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                    {isEn
                      ? "No price records match the current filters."
                      : "لا توجد أسعار مطابقة لمعايير التصفية الحالية."}
                  </td>
                </tr>
              ) : (
                filteredHistory.map((row) => {
                  const proj = row.project_id ? projectMap.get(row.project_id) : null;
                  const editableQuote =
                    row.source_type === "quote" ? quoteMap.get(row.source_id) : null;
                  return (
                    <tr
                      key={`${row.source_type}:${row.source_id}`}
                      className="border-b border-border/60 last:border-b-0"
                    >
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            row.source_type === "contract"
                              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200"
                              : "bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200"
                          }`}
                        >
                          {row.source_type === "contract"
                            ? isEn
                              ? "Contract"
                              : "عقد"
                            : isEn
                              ? "Quote"
                              : "عرض سعر"}
                        </span>
                        <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          {row.reference_no ?? "—"}
                          {row.source_type === "quote"
                            ? ` • ${getQuoteStatusLabel(
                                row.status as SubcontractorQuoteStatus,
                                isEn ? "en" : "ar"
                              )}`
                            : ""}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-foreground">
                          {row.subcontractor_name}
                        </p>
                        {proj ? (
                          <p className="text-[10px] text-muted-foreground">
                            {proj.project_code} — {proj.name}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-foreground">{row.item_description}</p>
                        <p className="text-[10px] text-muted-foreground">{row.discipline}</p>
                      </td>
                      <td className="px-3 py-2.5 text-center">{row.unit}</td>
                      <td className="px-3 py-2.5 text-end font-bold tabular-nums text-foreground">
                        {formatSAR(row.unit_rate_sar, isEn ? "en" : "ar")}
                      </td>
                      <td className="px-3 py-2.5 text-center text-[11px] text-muted-foreground tabular-nums">
                        {isEn ? "Adv:" : "مقدم:"} {row.advance_pct}% •{" "}
                        {isEn ? "Ret:" : "ضمان:"} {row.retention_pct}%
                        {row.payment_terms_days !== null
                          ? ` • ${row.payment_terms_days}${isEn ? "d" : "ي"}`
                          : ""}
                      </td>
                      <td className="px-3 py-2.5 text-center tabular-nums">
                        {row.price_date}
                      </td>
                      <td className="px-3 py-2.5 text-end">
                        {editableQuote ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditQuote(editableQuote)}
                              className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold hover:bg-muted"
                            >
                              <Edit3 className="h-3 w-3" />
                              <span>{isEn ? "Edit" : "تعديل"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => handleArchiveQuote(editableQuote.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-300 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-50 dark:border-amber-500/40 dark:text-amber-300"
                            >
                              <Archive className="h-3 w-3" />
                              <span>{isEn ? "Archive" : "أرشفة"}</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION 2: Comparison Matrix (2 to 4 subcontractors) */}
      <div className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
              <Scale className="h-4 w-4 text-primary dark:text-accent" />
              <span>
                {isEn
                  ? "Subcontractor Comparison Matrix (2 to 4)"
                  : "مصفوفة مقارنة المقاولين (2 إلى 4 مقاولين)"}
              </span>
            </h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {isEn
                ? "Select 2 to 4 subcontractors to compare latest net price, terms, performance score, and SVO ratio side by side."
                : "اختر من 2 إلى 4 مقاولين لمقارنة أحدث فئة سعر صافية، الشروط التعاقدية، التقييم العام، ونسبة أوامر التغيير جنباً إلى جنب."}
            </p>
          </div>
        </div>

        {/* Comparison Filters */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              {isEn ? "Filter Discipline" : "تصفية حسب التخصص"}
            </label>
            <select
              value={cmpDiscipline}
              onChange={(e) => setCmpDiscipline(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
            >
              <option value="">{isEn ? "All" : "الكل"}</option>
              {disciplines.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              {isEn ? "Filter Unit" : "تصفية حسب الوحدة"}
            </label>
            <select
              value={cmpUnit}
              onChange={(e) => setCmpUnit(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
            >
              <option value="">{isEn ? "All Units" : "جميع الوحدات"}</option>
              {units.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
              {isEn ? "Search Item" : "بحث في وصف البند"}
            </label>
            <input
              type="text"
              value={cmpSearch}
              onChange={(e) => setCmpSearch(e.target.value)}
              placeholder={isEn ? "e.g. concrete, plaster..." : "مثال: خرسانة، لياسة..."}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
            />
          </div>
        </div>

        {/* Subcontractor Picker Chips */}
        <div>
          <label className="mb-1.5 block text-[11px] font-semibold text-muted-foreground">
            {isEn
              ? `Select 2–4 Subcontractors (${selectedSubIds.length}/4)`
              : `اختر من 2 إلى 4 مقاولين للمقارنة (${selectedSubIds.length}/4)`}
          </label>
          <div className="flex flex-wrap gap-2">
            {subcontractors.map((sub) => {
              const selected = selectedSubIds.includes(sub.id);
              const disabled = !selected && selectedSubIds.length >= 4;
              return (
                <button
                  key={sub.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleSelectedSub(sub.id)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                    selected
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-background text-foreground hover:bg-muted disabled:opacity-40"
                  }`}
                >
                  {sub.name_ar}
                </button>
              );
            })}
          </div>
        </div>

        {/* Preview Formula Transparency Banner */}
        <div className="flex items-start gap-2 rounded-xl border border-sky-300/70 bg-sky-50/70 px-3.5 py-2.5 text-[11px] text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <strong>
              {isEn ? "Best Value (Preview Only):" : "الأفضل قيمة (معاينة استرشادية فقط):"}
            </strong>{" "}
            {isEn
              ? "Formula: 50% Price Competitiveness + 50% Approved Overall Score. Shown only when 2+ compared subcontractors have rates in the exact same unit. This is an indicative comparison aid, NOT an automatic award decision."
              : "المعادلة: 50% تنافسية السعر + 50% التقييم العام المعتمد. تظهر الشارة فقط عند وجود أسعار متقارنة بنفس الوحدة (unit) لدى مقاولين فأكثر، وهي أداة استرشادية للمقارنة وليست قرار ترسية تلقائياً."}
          </p>
        </div>

        {selectedSubIds.length < 2 ? (
          <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
            {isEn
              ? "Please select at least 2 subcontractors above to display the comparison matrix."
              : "يرجى اختيار مقاولَين على الأقل من الأعلى لعرض مصفوفة المقارنة."}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {comparisonMatrix.map(({ subcontractorId, scorecard, latestPrice }) => {
              const isLowest =
                bestValuePreview.eligible &&
                latestPrice !== null &&
                bestValuePreview.lowestRateSar !== null &&
                latestPrice.unit_rate_sar === bestValuePreview.lowestRateSar;
              const isBestValue =
                bestValuePreview.eligible &&
                bestValuePreview.winnerSubcontractorId === subcontractorId;
              const previewScore =
                bestValuePreview.scoresBySubcontractorId[subcontractorId];

              return (
                <div
                  key={subcontractorId}
                  className={`flex flex-col gap-3 rounded-2xl border p-4 ${
                    isBestValue
                      ? "border-emerald-400 bg-emerald-50/40 dark:border-emerald-500/50 dark:bg-emerald-500/10"
                      : "border-border bg-background"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <h3 className="text-sm font-bold text-foreground">
                        {scorecard?.name_ar ?? subcontractorId}
                      </h3>
                      {scorecard ? (
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${getClassificationBadgeClass(
                            scorecard.classification_status
                          )}`}
                        >
                          {getClassificationLabel(
                            scorecard.classification_status,
                            isEn ? "en" : "ar"
                          )}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {isBestValue ? (
                        <span className="inline-flex rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                          {isEn
                            ? "Best Value (Preview)"
                            : "الأفضل قيمة (معاينة)"}
                        </span>
                      ) : null}
                      {isLowest ? (
                        <span className="inline-flex rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:text-amber-200">
                          {isEn ? "Lowest Price" : "أقل سعر"}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-border pt-2 text-xs">
                    <div>
                      <p className="text-[10px] text-muted-foreground">
                        {isEn ? "Latest Net Rate (ex-VAT)" : "أحدث فئة صافية بالريال"}
                      </p>
                      {latestPrice ? (
                        <>
                          <p className="text-base font-bold tabular-nums text-foreground">
                            {formatSAR(latestPrice.unit_rate_sar, isEn ? "en" : "ar")}{" "}
                            <span className="text-[11px] font-normal text-muted-foreground">
                              / {latestPrice.unit}
                            </span>
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {latestPrice.source_type === "contract"
                              ? isEn
                                ? "Contract"
                                : "عقد"
                              : isEn
                                ? "Quote"
                                : "عرض سعر"}{" "}
                            • {latestPrice.price_date}
                          </p>
                        </>
                      ) : (
                        <p className="text-muted-foreground">
                          {isEn ? "No matching price" : "لا يوجد سعر مطابق"}
                        </p>
                      )}
                    </div>

                    {latestPrice ? (
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        <p>
                          {isEn ? "Advance:" : "المقدم:"} {latestPrice.advance_pct}% •{" "}
                          {isEn ? "Retention:" : "الضمان:"} {latestPrice.retention_pct}%
                        </p>
                        <p>
                          {isEn ? "Payment terms:" : "مدة السداد:"}{" "}
                          {latestPrice.payment_terms_days !== null
                            ? `${latestPrice.payment_terms_days} ${isEn ? "days" : "يوم"}`
                            : "—"}
                        </p>
                      </div>
                    ) : null}

                    <div className="border-t border-border pt-2">
                      <p className="text-[10px] text-muted-foreground">
                        {isEn ? "Overall Rating (Approved)" : "التقييم العام (معتمد)"}
                      </p>
                      {scorecard?.avg_overall_score !== null && scorecard ? (
                        <div className="space-y-0.5 tabular-nums">
                          <p className="inline-flex items-center gap-1 font-bold text-foreground">
                            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                            {scorecard.avg_overall_score.toFixed(2)} / 5
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {isEn ? "Quality:" : "الجودة:"}{" "}
                            {scorecard.avg_quality_score?.toFixed(1) ?? "—"} •{" "}
                            {isEn ? "Schedule:" : "الوقت:"}{" "}
                            {scorecard.avg_schedule_score?.toFixed(1) ?? "—"}
                          </p>
                        </div>
                      ) : (
                        <p className="text-muted-foreground">—</p>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 border-t border-border pt-2 text-[11px] tabular-nums">
                      <div>
                        <p className="text-[10px] text-muted-foreground">
                          {isEn ? "Projects" : "المشاريع السابقة"}
                        </p>
                        <p className="font-bold text-foreground">
                          {scorecard?.distinct_project_count ?? 0}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted-foreground">
                          {isEn ? "SVO %" : "نسبة SVO %"}
                        </p>
                        <p className="font-bold text-foreground">
                          {scorecard?.svo_ratio_pct !== null && scorecard
                            ? `${scorecard.svo_ratio_pct.toFixed(2)}%`
                            : "—"}
                        </p>
                      </div>
                    </div>

                    {bestValuePreview.eligible && previewScore !== undefined ? (
                      <div className="border-t border-border pt-2 text-[11px] tabular-nums">
                        <p className="text-[10px] text-muted-foreground">
                          {isEn ? "Preview Score (50/50)" : "درجة المعاينة (50/50)"}
                        </p>
                        <p className="font-bold text-emerald-700 dark:text-emerald-300">
                          {previewScore.toFixed(2)} / 100
                        </p>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal: Record / Edit Quote */}
      {quoteModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-bold text-foreground">
                {editingQuote
                  ? isEn
                    ? "Edit Subcontractor Quote"
                    : "تعديل عرض السعر"
                  : isEn
                    ? "Record Subcontractor Quote"
                    : "تسجيل عرض سعر مقاول باطن"}
              </h3>
              <button
                type="button"
                onClick={() => setQuoteModalOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveQuote} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Subcontractor *" : "المقاول *"}
                  </label>
                  <select
                    required
                    disabled={Boolean(editingQuote)}
                    value={qSubId}
                    onChange={(e) => setQSubId(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="">{isEn ? "— Select —" : "— اختر المقاول —"}</option>
                    {subcontractors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name_ar}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Project (Optional)" : "المشروع (اختياري)"}
                  </label>
                  <select
                    value={qProjectId}
                    onChange={(e) => setQProjectId(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="">{isEn ? "— General —" : "— عام / بدون مشروع —"}</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Discipline *" : "التخصص *"}
                  </label>
                  <input
                    type="text"
                    required
                    value={qDiscipline}
                    onChange={(e) => setQDiscipline(e.target.value)}
                    placeholder={isEn ? "e.g. Structural, MEP" : "مثال: خرسانات، كهرباء، تشطيبات"}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Unit *" : "الوحدة *"}
                  </label>
                  <input
                    type="text"
                    required
                    value={qUnit}
                    onChange={(e) => setQUnit(e.target.value)}
                    placeholder={isEn ? "e.g. m2, m3, lump sum" : "مثال: م2، م3، مقطوعية"}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Item Description *" : "وصف البند *"}
                </label>
                <input
                  type="text"
                  required
                  value={qDesc}
                  onChange={(e) => setQDesc(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Unit Rate SAR (ex-VAT) *" : "فئة السعر ر.س (قبل الضريبة) *"}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={qRate}
                    onChange={(e) => setQRate(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Quote Date *" : "تاريخ العرض *"}
                  </label>
                  <input
                    type="date"
                    required
                    value={qDate}
                    onChange={(e) => setQDate(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Valid Until" : "صالح حتى تاريخ"}
                  </label>
                  <input
                    type="date"
                    value={qValidUntil}
                    onChange={(e) => setQValidUntil(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Advance %" : "نسبة الدفعة المقدمة %"}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={qAdvancePct}
                    onChange={(e) => setQAdvancePct(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Retention %" : "نسبة الضمان %"}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={qRetentionPct}
                    onChange={(e) => setQRetentionPct(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Payment Terms (Days)" : "مدة السداد (بالأيام)"}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={qPaymentTerms}
                    onChange={(e) => setQPaymentTerms(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Quote Reference" : "رقم / مرجع عرض السعر"}
                  </label>
                  <input
                    type="text"
                    value={qRef}
                    onChange={(e) => setQRef(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold">
                    {isEn ? "Status" : "حالة العرض"}
                  </label>
                  <select
                    value={qStatus}
                    onChange={(e) =>
                      setQStatus(
                        e.target.value as Exclude<SubcontractorQuoteStatus, "archived">
                      )
                    }
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="active">{isEn ? "Active" : "سارٍ"}</option>
                    <option value="awarded">{isEn ? "Awarded" : "مرسى"}</option>
                    <option value="expired">{isEn ? "Expired" : "منتهي الصلاحية"}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isEn ? "Notes" : "ملاحظات"}
                </label>
                <textarea
                  rows={2}
                  value={qNotes}
                  onChange={(e) => setQNotes(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setQuoteModalOpen(false)}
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
                  <span>{isEn ? "Save Quote" : "حفظ عرض السعر"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
