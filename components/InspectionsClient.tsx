"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ClipboardCheck,
  Eye,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { createInspectionRequestAction } from "@/app/(dashboard)/inspections/actions";
import { EmptyState } from "@/components/EmptyState";
import { useLanguage } from "@/components/LanguageProvider";
import { Pagination } from "@/components/Pagination";
import {
  INSPECTION_DISCIPLINES,
  INSPECTION_DISCIPLINE_LABELS,
  INSPECTION_STATUSES,
  INSPECTION_STATUS_LABELS,
  INSPECTION_TYPES,
  hasOpenInspectionComments,
  isInspectionOverdue,
  type InspectionDiscipline,
  type InspectionRequestRow,
  type InspectionType,
} from "@/lib/field-qa-types";
import { formatRiyadhDate } from "@/lib/format";
import { tFieldQa } from "@/lib/i18n";

export interface ProjectOption {
  id: string;
  project_code: string;
  name: string;
}

export interface BoqOption {
  id: string;
  project_id: string;
  item_code: string;
  title: string;
  unit: string | null;
}

export function InspectionsClient({
  rows,
  supersededRevisionIds = [],
  totalCount,
  currentPage,
  pageSize,
  projects,
  boqOptions,
  riyadhToday,
  canCreate,
  loadError,
}: {
  rows: InspectionRequestRow[];
  supersededRevisionIds?: string[];
  totalCount: number;
  currentPage: number;
  pageSize: number;
  projects: ProjectOption[];
  boqOptions: BoqOption[];
  riyadhToday: string;
  canCreate: boolean;
  loadError: string | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, isRtl } = useLanguage();
  const [isPending, startTransition] = useTransition();

  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [requestType, setRequestType] = useState<InspectionType>("WIR");
  const [title, setTitle] = useState("");
  const [locationArea, setLocationArea] = useState("");
  const [discipline, setDiscipline] = useState<InspectionDiscipline>("civil");
  const [requiredDate, setRequiredDate] = useState(riyadhToday);
  const [boqItemId, setBoqItemId] = useState("");

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const supersededSet = new Set(supersededRevisionIds);
  const filteredBoq = boqOptions.filter((b) => b.project_id === projectId);

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    params.set("page", "1");
    router.push(`/inspections?${params.toString()}`);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    startTransition(async () => {
      const res = await createInspectionRequestAction({
        projectId,
        requestType,
        title,
        locationArea,
        discipline,
        requiredInspectionDate: requiredDate,
        boqItemId: boqItemId || null,
        requestedDate: riyadhToday,
      });
      if (!res.ok) {
        setFormError(res.message);
        return;
      }
      setCreateOpen(false);
      setTitle("");
      setLocationArea("");
      setBoqItemId("");
      if (res.id) router.push(`/inspections/${res.id}`);
      else router.refresh();
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-foreground">
            <ClipboardCheck className="h-6 w-6 text-primary dark:text-accent" />
            <span>{tFieldQa("inspections_title", locale)}</span>
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {tFieldQa("inspections_subtitle", locale)}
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
            <span>{tFieldQa("new_inspection", locale)}</span>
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
          <option value="">{isRtl ? "كل المشاريع" : "All Projects"}</option>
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
          <option value="">
            {isRtl ? "كل الأنواع (WIR/MIR)" : "All Types (WIR/MIR)"}
          </option>
          {INSPECTION_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <select
          value={searchParams.get("status") ?? ""}
          onChange={(e) => updateFilter("status", e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="">{isRtl ? "كل الحالات" : "All Statuses"}</option>
          {INSPECTION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {isRtl
                ? INSPECTION_STATUS_LABELS[s].ar
                : INSPECTION_STATUS_LABELS[s].en}
            </option>
          ))}
        </select>

        <select
          value={searchParams.get("discipline") ?? ""}
          onChange={(e) => updateFilter("discipline", e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="">{isRtl ? "كل التخصصات" : "All Disciplines"}</option>
          {INSPECTION_DISCIPLINES.map((d) => (
            <option key={d} value={d}>
              {isRtl
                ? INSPECTION_DISCIPLINE_LABELS[d].ar
                : INSPECTION_DISCIPLINE_LABELS[d].en}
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

      {rows.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title={tFieldQa("no_inspections_title", locale)}
          description={tFieldQa("no_inspections_desc", locale)}
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
          <table
            className={`w-full min-w-[780px] text-xs ${
              isRtl ? "text-right" : "text-left"
            }`}
          >
            <thead>
              <tr className="border-b border-border bg-muted/50 text-muted-foreground">
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "المرجع" : "Ref"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "المشروع" : "Project"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "العنوان والموقع" : "Title & Location"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "التخصص" : "Discipline"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "موعد الفحص" : "Required Date"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "الحالة" : "Status"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "إجراء" : "Action"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row) => {
                const proj = projectMap.get(row.project_id);
                const statusMeta = INSPECTION_STATUS_LABELS[row.status];
                const overdue = isInspectionOverdue(row, riyadhToday);
                const openComments = hasOpenInspectionComments(row);
                return (
                  <tr key={row.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3 font-mono font-semibold text-foreground">
                      <span>{row.reference_no}</span>
                      {row.revision_no > 0 ? (
                        <span className="ms-1 text-[10px] text-muted-foreground">
                          Rev.{row.revision_no}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {proj ? proj.project_code : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-foreground">{row.title}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {row.location_area}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {isRtl
                        ? INSPECTION_DISCIPLINE_LABELS[row.discipline].ar
                        : INSPECTION_DISCIPLINE_LABELS[row.discipline].en}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-foreground">
                      <div>
                        {formatRiyadhDate(
                          row.required_inspection_date,
                          undefined,
                          locale
                        )}
                      </div>
                      {overdue ? (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30">
                          <AlertTriangle className="h-3 w-3" />
                          {tFieldQa("overdue_inspection", locale)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
                        >
                          {isRtl ? statusMeta.ar : statusMeta.en}
                        </span>
                        {openComments ? (
                          <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30">
                            {tFieldQa("open_comments_badge", locale)}
                          </span>
                        ) : null}
                        {row.drawing_revision_id &&
                        supersededSet.has(row.drawing_revision_id) ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-950 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:ring-amber-400/40">
                            <AlertTriangle className="h-3 w-3" />
                            {isRtl ? "مخطط مستبدل" : "Superseded Drawing"}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/inspections/${row.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-muted"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{isRtl ? "التفاصيل" : "Details"}</span>
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {totalCount > pageSize ? (
        <Pagination
          currentPage={currentPage}
          totalCount={totalCount}
          pageSize={pageSize}
          buildHref={(page) => {
            const params = new URLSearchParams(searchParams.toString());
            params.set("page", String(page));
            return `/inspections?${params.toString()}`;
          }}
        />
      ) : null}

      {/* Create Modal */}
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
                {tFieldQa("new_inspection", locale)}
              </h2>
              <button
                type="button"
                onClick={() => !isPending && setCreateOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
                aria-label={isRtl ? "إغلاق" : "Close"}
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
                    {isRtl ? "المشروع *" : "Project *"}
                  </label>
                  <select
                    required
                    value={projectId}
                    onChange={(e) => {
                      setProjectId(e.target.value);
                      setBoqItemId("");
                    }}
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
                    {isRtl ? "النوع *" : "Type *"}
                  </label>
                  <select
                    value={requestType}
                    onChange={(e) =>
                      setRequestType(e.target.value as InspectionType)
                    }
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                  >
                    <option value="WIR">
                      {isRtl
                        ? "WIR — طلب فحص أعمال"
                        : "WIR — Work Inspection Request"}
                    </option>
                    <option value="MIR">
                      {isRtl
                        ? "MIR — طلب فحص مواد"
                        : "MIR — Material Inspection Request"}
                    </option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-foreground">
                  {isRtl ? "العنوان *" : "Title *"}
                </label>
                <input
                  required
                  maxLength={250}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    isRtl
                      ? "مثال: استلام حديد تسليح بلاطة الدور الثاني"
                      : "e.g. Second floor slab rebar inspection"
                  }
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-foreground">
                    {isRtl ? "الموقع / المنطقة *" : "Location / Area *"}
                  </label>
                  <input
                    required
                    maxLength={250}
                    value={locationArea}
                    onChange={(e) => setLocationArea(e.target.value)}
                    placeholder={
                      isRtl
                        ? "مثال: المبنى A — محور 1-4"
                        : "e.g. Building A — Grid 1-4"
                    }
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-foreground">
                    {isRtl ? "التخصص *" : "Discipline *"}
                  </label>
                  <select
                    value={discipline}
                    onChange={(e) =>
                      setDiscipline(e.target.value as InspectionDiscipline)
                    }
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                  >
                    {INSPECTION_DISCIPLINES.map((d) => (
                      <option key={d} value={d}>
                        {isRtl
                          ? INSPECTION_DISCIPLINE_LABELS[d].ar
                          : INSPECTION_DISCIPLINE_LABELS[d].en}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-foreground">
                    {isRtl
                      ? "تاريخ الفحص المطلوب *"
                      : "Required Inspection Date *"}
                  </label>
                  <input
                    type="date"
                    required
                    min={riyadhToday}
                    value={requiredDate}
                    onChange={(e) => setRequiredDate(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-foreground">
                    {isRtl
                      ? "بند جدول الكميات (اختياري)"
                      : "BOQ Item (optional)"}
                  </label>
                  <select
                    value={boqItemId}
                    onChange={(e) => setBoqItemId(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
                  >
                    <option value="">{isRtl ? "بدون ربط" : "Unlinked"}</option>
                    {filteredBoq.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.item_code} — {b.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                disabled={isPending}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                {isRtl ? "إلغاء" : "Cancel"}
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-95 disabled:opacity-50"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>{isRtl ? "إنشاء مسودة" : "Create Draft"}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
