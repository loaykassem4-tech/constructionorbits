"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Compass,
  Eye,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { createPreconStudyAction } from "@/app/(dashboard)/precon/actions";
import { EmptyState } from "@/components/EmptyState";
import { useLanguage } from "@/components/LanguageProvider";
import { formatRiyadhDate, formatSAR } from "@/lib/format";
import {
  PRECON_FINISH_TIERS,
  PRECON_SCOPE_OPTIONS,
  PRECON_STUDY_STATUSES,
  type PreconFinishTier,
} from "@/lib/precon-pricing";
import {
  getPreconBidOutcomeBadgeClass,
  getPreconBidOutcomeLabel,
  getPreconFinishTierLabel,
  getPreconStatusBadgeClass,
  getPreconStatusLabel,
  getPreconValidityState,
  type PreconStudyRow,
} from "@/lib/precon-types";

export function PreconPipelineClient({
  studies,
  riyadhToday,
  loadError,
}: {
  studies: PreconStudyRow[];
  riyadhToday: string;
  loadError: string | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, isRtl } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();

  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("");
  const [clientName, setClientName] = useState("");
  const [location, setLocation] = useState("");
  const [floors, setFloors] = useState("");
  const [area, setArea] = useState("");
  const [height, setHeight] = useState("");
  const [finishTier, setFinishTier] = useState<PreconFinishTier>("standard");
  const [outputLanguage, setOutputLanguage] = useState<"ar" | "en" | "bilingual">("bilingual");
  const [validUntil, setValidUntil] = useState("");
  const [scope, setScope] = useState<string[]>(["Concrete", "MEP"]);

  const activeStatus = searchParams.get("status") ?? "";
  const filtered = activeStatus
    ? studies.filter((s) => s.status === activeStatus)
    : studies;

  const toggleScope = (item: string) => {
    setScope((prev) =>
      prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item]
    );
  };

  const setStatusFilter = (status: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (status) params.set("status", status);
    else params.delete("status");
    router.push(`/precon?${params.toString()}`);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    startTransition(async () => {
      const res = await createPreconStudyAction({
        projectName,
        clientName: clientName || null,
        location: location || null,
        floors: floors ? Number.parseInt(floors, 10) : null,
        approxAreaSqm: area ? Number(area) : null,
        approxHeightM: height ? Number(height) : null,
        scopeChecklist: scope,
        finishTier,
        outputLanguage,
        validUntil: validUntil || null,
      });
      if (!res.ok) {
        setFormError(res.message);
        return;
      }
      setCreateOpen(false);
      if (res.id) router.push(`/precon/${res.id}`);
      else router.refresh();
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-foreground">
            <Compass className="h-6 w-6 text-primary dark:text-accent" />
            <span>
              {isEn ? "Pre-Construction Studio" : "استوديو ما قبل التنفيذ"}
            </span>
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {isEn
              ? "Intake, clarifications, deterministic pricing, method statements, and conversion to active projects."
              : "إدارة دراسات المشاريع الجديدة، الاستفسارات، التسعير الحتمي، طرق التنفيذ، والتحويل إلى مشاريع نشطة."}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setCreateOpen(true);
          }}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground shadow-xs hover:opacity-95"
        >
          <Plus className="h-4 w-4" />
          <span>{isEn ? "New Study" : "دراسة جديدة"}</span>
        </button>
      </div>

      {/* Pipeline Status Pills */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setStatusFilter("")}
          className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
            activeStatus === ""
              ? "bg-primary text-primary-foreground"
              : "border border-border bg-card text-foreground hover:bg-muted"
          }`}
        >
          {isEn ? "All" : "الكل"} ({studies.length})
        </button>
        {PRECON_STUDY_STATUSES.map((st) => {
          const count = studies.filter((s) => s.status === st).length;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                activeStatus === st
                  ? "bg-primary text-primary-foreground"
                  : "border border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              {getPreconStatusLabel(st, locale)} ({count})
            </button>
          );
        })}
      </div>

      {loadError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <EmptyState
          icon={Compass}
          title={isEn ? "No studies found" : "لا توجد دراسات ما قبل التنفيذ"}
          description={
            isEn
              ? "Create a new study to start intake, clarifications, and pricing."
              : "أنشئ دراسة جديدة لبدء الاستقبال والاستفسارات والتسعير."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
          <table className={`w-full min-w-[860px] text-xs ${isRtl ? "text-right" : "text-left"}`}>
            <thead>
              <tr className="border-b border-border bg-muted/50 text-muted-foreground">
                <th className="px-4 py-3 font-semibold">{isEn ? "Code" : "الرمز"}</th>
                <th className="px-4 py-3 font-semibold">{isEn ? "Project" : "المشروع"}</th>
                <th className="px-4 py-3 font-semibold">{isEn ? "Stage" : "المرحلة"}</th>
                <th className="px-4 py-3 font-semibold">{isEn ? "Outcome" : "النتيجة"}</th>
                <th className="px-4 py-3 font-semibold">{isEn ? "Validity" : "صلاحية العرض"}</th>
                <th className="px-4 py-3 text-end font-semibold">{isEn ? "Total (Incl. VAT)" : "الإجمالي شامل الضريبة"}</th>
                <th className="px-4 py-3 font-semibold">{isEn ? "Action" : "إجراء"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((s) => {
                const vState = getPreconValidityState(
                  s.valid_until,
                  s.status,
                  s.bid_outcome,
                  riyadhToday
                );
                return (
                  <tr key={s.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3 font-mono font-bold text-foreground">
                      {s.study_code}
                      {s.revision_no > 0 ? (
                        <span className="ms-1 text-[10px] text-muted-foreground">
                          Rev.{s.revision_no}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-foreground">{s.project_name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {[s.client_name, s.location].filter(Boolean).join(" • ") || "—"}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getPreconStatusBadgeClass(s.status)}`}
                      >
                        {getPreconStatusLabel(s.status, locale)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {s.bid_outcome ? (
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getPreconBidOutcomeBadgeClass(s.bid_outcome)}`}
                        >
                          {getPreconBidOutcomeLabel(s.bid_outcome, locale)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {s.valid_until ? (
                        <div className="flex flex-col items-start gap-1">
                          <span>{formatRiyadhDate(s.valid_until, undefined, locale)}</span>
                          {vState === "expired" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200">
                              <AlertTriangle className="h-3 w-3" />
                              {isEn ? "Expired" : "منتهي"}
                            </span>
                          ) : vState === "expiring_soon" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200">
                              <AlertTriangle className="h-3 w-3" />
                              {isEn ? "Expiring Soon" : "ينتهي قريباً"}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-end font-bold tabular-nums text-foreground">
                      {formatSAR(s.total_sar, locale)}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/precon/${s.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold hover:bg-muted"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{isEn ? "Open" : "فتح"}</span>
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Study Modal */}
      {createOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs" role="dialog" aria-modal="true">
          <form onSubmit={handleCreate} className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-border bg-card shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-base font-bold text-foreground">
                {isEn ? "New Pre-Construction Study" : "دراسة ما قبل تنفيذ جديدة"}
              </h2>
              <button type="button" onClick={() => !isPending && setCreateOpen(false)} className="rounded-lg p-1 text-muted-foreground hover:bg-muted">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4 text-xs">
              {formError ? (
                <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-semibold">{isEn ? "Project Name *" : "اسم المشروع *"}</label>
                  <input required value={projectName} onChange={(e) => setProjectName(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">{isEn ? "Client Name" : "اسم العميل"}</label>
                  <input value={clientName} onChange={(e) => setClientName(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">{isEn ? "Location" : "الموقع"}</label>
                  <input value={location} onChange={(e) => setLocation(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">{isEn ? "Floors" : "عدد الطوابق"}</label>
                  <input type="number" min={0} value={floors} onChange={(e) => setFloors(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">{isEn ? "Approx. Area (sqm)" : "المساحة التقريبية (م²)"}</label>
                  <input type="number" min={0} step="0.01" value={area} onChange={(e) => setArea(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">{isEn ? "Approx. Height (m)" : "الارتفاع التقريبي (م)"}</label>
                  <input type="number" min={0} step="0.01" value={height} onChange={(e) => setHeight(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">{isEn ? "Offer Valid Until" : "صلاحية العرض حتى"}</label>
                  <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">{isEn ? "Finish Tier" : "مستوى التشطيب"}</label>
                  <select value={finishTier} onChange={(e) => setFinishTier(e.target.value as PreconFinishTier)} className="w-full rounded-xl border border-border bg-background px-3 py-2">
                    {PRECON_FINISH_TIERS.map((t) => (
                      <option key={t} value={t}>{getPreconFinishTierLabel(t, locale)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold">{isEn ? "Output Language" : "لغة المخرجات"}</label>
                  <select value={outputLanguage} onChange={(e) => setOutputLanguage(e.target.value as "ar" | "en" | "bilingual")} className="w-full rounded-xl border border-border bg-background px-3 py-2">
                    <option value="ar">{isEn ? "Arabic" : "العربية"}</option>
                    <option value="en">{isEn ? "English" : "الإنجليزية"}</option>
                    <option value="bilingual">{isEn ? "Bilingual" : "ثنائي اللغة"}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block font-semibold">{isEn ? "Scope Checklist" : "نطاق الأعمال"}</label>
                <div className="flex flex-wrap gap-2">
                  {PRECON_SCOPE_OPTIONS.map((item) => (
                    <label key={item} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-1">
                      <input type="checkbox" checked={scope.includes(item)} onChange={() => toggleScope(item)} />
                      <span>{item}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
              <button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-border px-4 py-2 text-xs font-semibold">
                {isEn ? "Cancel" : "إلغاء"}
              </button>
              <button type="submit" disabled={isPending} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60">
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>{isEn ? "Create Study" : "إنشاء الدراسة"}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
