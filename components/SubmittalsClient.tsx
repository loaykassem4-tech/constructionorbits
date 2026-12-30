"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Eye,
  FileCheck2,
  Info,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { createSubmittalAction } from "@/app/(dashboard)/submittals/actions";
import { EmptyState } from "@/components/EmptyState";
import { useLanguage } from "@/components/LanguageProvider";
import { formatRiyadhDate } from "@/lib/format";
import {
  SUBMITTAL_DISCIPLINES,
  SUBMITTAL_REVISION_STATUSES,
  SUBMITTAL_TYPES,
  getSubmittalDisciplineLabel,
  getSubmittalStatusBadgeClass,
  getSubmittalStatusLabel,
  getSubmittalTypeLabel,
  isSubmittalRevisionOverdue,
  type SubmittalDiscipline,
  type SubmittalRevisionRow,
  type SubmittalRow,
  type SubmittalType,
} from "@/lib/submittals";

export interface SubmittalListProjectOption {
  id: string;
  project_code: string;
  name: string;
}

export interface SubmittalRegisterItem {
  submittal: SubmittalRow;
  latestRevision: SubmittalRevisionRow | null;
  hasNewerUnderReview: boolean;
}

export function SubmittalsClient({
  items,
  projects,
  riyadhToday,
  canCreate,
  isSiteEngineer,
  loadError,
}: {
  items: SubmittalRegisterItem[];
  projects: SubmittalListProjectOption[];
  riyadhToday: string;
  canCreate: boolean;
  isSiteEngineer: boolean;
  loadError: string | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, isRtl } = useLanguage();
  const isEn = locale === "en";
  const [isPending, startTransition] = useTransition();

  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [submittalType, setSubmittalType] = useState<SubmittalType>("SD");
  const [submittalNo, setSubmittalNo] = useState("");
  const [title, setTitle] = useState("");
  const [discipline, setDiscipline] = useState<SubmittalDiscipline>("civil");
  const [description, setDescription] = useState("");

  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    router.push(`/submittals?${params.toString()}`);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    startTransition(async () => {
      const res = await createSubmittalAction({
        projectId,
        submittalType,
        submittalNo,
        title,
        discipline,
        description: description || null,
      });
      if (!res.ok) {
        setFormError(res.message);
        return;
      }
      setCreateOpen(false);
      setSubmittalNo("");
      setTitle("");
      setDescription("");
      if (res.id) router.push(`/submittals/${res.id}`);
      else router.refresh();
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-foreground">
            <FileCheck2 className="h-6 w-6 text-primary dark:text-accent" />
            <span>
              {isEn
                ? "Drawings & Material Submittals (SD / MS)"
                : "المخططات التنفيذية واعتماد المواد (SD / MS)"}
            </span>
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {isSiteEngineer
              ? isEn
                ? "Read-only view of current approved revisions for your assigned projects (non-pricing files only)."
                : "عرض للقراءة فقط للإصدارات المعتمدة الحالية لمشاريعك المكلّف بها (بدون ملفات التسعير)."
              : isEn
                ? "Track shop drawings, material submittals, consultant decisions, and revision history."
                : "متابعة المخططات التنفيذية واعتمادات المواد وسجل الإصدارات وقرارات الاستشاري."}
          </p>
        </div>

        {canCreate && projects.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              if (!projectId && projects[0]) setProjectId(projects[0].id);
              setCreateOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground shadow-xs hover:opacity-95"
          >
            <Plus className="h-4 w-4" />
            <span>{isEn ? "New Submittal" : "اعتماد جديد"}</span>
          </button>
        ) : null}
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-border bg-card p-3.5 sm:grid-cols-4">
        <select
          value={searchParams.get("project") ?? ""}
          onChange={(e) => updateFilter("project", e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="">{isEn ? "All Projects" : "كل المشاريع"}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.project_code} — {p.name}
            </option>
          ))}
        </select>

        <select
          value={searchParams.get("type") ?? ""}
          onChange={(e) => updateFilter("type", e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="">{isEn ? "All Types" : "كل الأنواع"}</option>
          {SUBMITTAL_TYPES.map((t) => (
            <option key={t} value={t}>
              {getSubmittalTypeLabel(t, locale)}
            </option>
          ))}
        </select>

        <select
          value={searchParams.get("discipline") ?? ""}
          onChange={(e) => updateFilter("discipline", e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="">{isEn ? "All Disciplines" : "كل التخصصات"}</option>
          {SUBMITTAL_DISCIPLINES.map((d) => (
            <option key={d} value={d}>
              {getSubmittalDisciplineLabel(d, locale)}
            </option>
          ))}
        </select>

        <select
          value={searchParams.get("status") ?? ""}
          onChange={(e) => updateFilter("status", e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="">{isEn ? "All Statuses" : "كل الحالات"}</option>
          {SUBMITTAL_REVISION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {getSubmittalStatusLabel(s, locale)}
            </option>
          ))}
        </select>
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

      {items.length === 0 ? (
        <EmptyState
          icon={FileCheck2}
          title={
            isEn ? "No submittals found" : "لا توجد مخططات أو اعتمادات مواد"
          }
          description={
            isEn
              ? "No drawings or material submittals match your current filters."
              : "لا توجد سجلات مطابقة لمعايير التصفية الحالية."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
          <table
            className={`w-full min-w-[820px] text-xs ${
              isRtl ? "text-right" : "text-left"
            }`}
          >
            <thead>
              <tr className="border-b border-border bg-muted/50 text-muted-foreground">
                <th className="px-4 py-3 font-semibold">
                  {isEn ? "Number" : "الرقم"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isEn ? "Type" : "النوع"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isEn ? "Project" : "المشروع"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isEn ? "Title" : "العنوان"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isEn ? "Discipline" : "التخصص"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isEn ? "Revision / Status" : "الإصدار / الحالة"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isEn ? "Action" : "إجراء"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map(({ submittal, latestRevision, hasNewerUnderReview }) => {
                const proj = projectMap.get(submittal.project_id);
                const overdue = latestRevision
                  ? isSubmittalRevisionOverdue(latestRevision, riyadhToday)
                  : false;
                return (
                  <tr key={submittal.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3 font-mono font-semibold text-foreground">
                      {submittal.submittal_no}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-foreground">
                        {submittal.submittal_type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {proj ? proj.project_code : "—"}
                    </td>
                    <td className="px-4 py-3 font-semibold text-foreground">
                      {submittal.title}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {getSubmittalDisciplineLabel(submittal.discipline, locale)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        {latestRevision ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] font-bold text-foreground">
                              {latestRevision.revision_code}
                            </span>
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${getSubmittalStatusBadgeClass(
                                latestRevision.status
                              )}`}
                            >
                              {getSubmittalStatusLabel(
                                latestRevision.status,
                                locale
                              )}
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                        {overdue && latestRevision?.required_response_date ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30">
                            <AlertTriangle className="h-3 w-3" />
                            {isEn ? "Overdue" : "متأخر"} (
                            {formatRiyadhDate(
                              latestRevision.required_response_date,
                              undefined,
                              locale
                            )}
                            )
                          </span>
                        ) : null}
                        {isSiteEngineer && hasNewerUnderReview ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30">
                            <Info className="h-3 w-3" />
                            {isEn
                              ? "Newer revision under review"
                              : "إصدار أحدث قيد المراجعة"}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/submittals/${submittal.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-muted"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{isEn ? "Details" : "التفاصيل"}</span>
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Submittal Modal */}
      {createOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreate}
            className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-base font-bold text-foreground">
                {isEn
                  ? "New Drawing / Material Submittal"
                  : "إنشاء مخطط تنفيذي / اعتماد مواد"}
              </h2>
              <button
                type="button"
                onClick={() => !isPending && setCreateOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
                aria-label={isEn ? "Close" : "إغلاق"}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 px-5 py-4 text-xs">
              {formError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-foreground">
                    {isEn ? "Project *" : "المشروع *"}
                  </label>
                  <select
                    required
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-foreground">
                    {isEn ? "Type *" : "النوع *"}
                  </label>
                  <select
                    value={submittalType}
                    onChange={(e) =>
                      setSubmittalType(e.target.value as SubmittalType)
                    }
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                  >
                    {SUBMITTAL_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {getSubmittalTypeLabel(t, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-foreground">
                    {isEn ? "Submittal No. *" : "رقم الاعتماد *"}
                  </label>
                  <input
                    required
                    value={submittalNo}
                    onChange={(e) => setSubmittalNo(e.target.value)}
                    placeholder={submittalType === "SD" ? "SD-AR-001" : "MS-EL-001"}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-foreground"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-foreground">
                    {isEn ? "Discipline *" : "التخصص *"}
                  </label>
                  <select
                    value={discipline}
                    onChange={(e) =>
                      setDiscipline(e.target.value as SubmittalDiscipline)
                    }
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                  >
                    {SUBMITTAL_DISCIPLINES.map((d) => (
                      <option key={d} value={d}>
                        {getSubmittalDisciplineLabel(d, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-foreground">
                  {isEn ? "Title *" : "العنوان *"}
                </label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold text-foreground">
                  {isEn ? "Description" : "الوصف"}
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setCreateOpen(false)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold hover:bg-muted"
              >
                {isEn ? "Cancel" : "إلغاء"}
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-95 disabled:opacity-60"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>{isEn ? "Create (Rev 00)" : "إنشاء (Rev 00)"}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
