"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ClockAlert,
  Eye,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { createProjectDelayAction } from "@/app/(dashboard)/delays/actions";
import { EmptyState } from "@/components/EmptyState";
import { useLanguage } from "@/components/LanguageProvider";
import { Pagination } from "@/components/Pagination";
import {
  DELAY_CAUSE_CATEGORIES,
  DELAY_CAUSE_LABELS,
  DELAY_RECORD_TYPES,
  DELAY_RECORD_TYPE_LABELS,
  DELAY_STATUSES,
  DELAY_STATUS_LABELS,
  getDelayNoticeUrgency,
  type DelayCauseCategory,
  type DelayRecordType,
  type ProjectDelayRow,
} from "@/lib/field-qa-types";
import { formatRiyadhDate } from "@/lib/format";
import { tFieldQa } from "@/lib/i18n";

export interface DelayProjectOption {
  id: string;
  project_code: string;
  name: string;
}

export interface DelayChangeOrderOption {
  id: string;
  project_id: string;
  co_number: string;
  description: string;
}

export function DelaysClient({
  rows,
  totalCount,
  currentPage,
  pageSize,
  projects,
  changeOrders,
  riyadhToday,
  canCreate,
  canLinkChangeOrder,
  loadError,
}: {
  rows: ProjectDelayRow[];
  totalCount: number;
  currentPage: number;
  pageSize: number;
  projects: DelayProjectOption[];
  changeOrders: DelayChangeOrderOption[];
  riyadhToday: string;
  canCreate: boolean;
  canLinkChangeOrder: boolean;
  loadError: string | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, isRtl } = useLanguage();
  const [isPending, startTransition] = useTransition();

  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [recordType, setRecordType] = useState<DelayRecordType>("delay_event");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [causeCategory, setCauseCategory] =
    useState<DelayCauseCategory>("consultant");
  const [issuedByName, setIssuedByName] = useState("");
  const [startDate, setStartDate] = useState(riyadhToday);
  const [awarenessDate, setAwarenessDate] = useState(riyadhToday);
  const [noticePeriodDays, setNoticePeriodDays] = useState("28");
  const [claimedEotDays, setClaimedEotDays] = useState("0");
  const [costImpactFlag, setCostImpactFlag] = useState(false);
  const [changeOrderId, setChangeOrderId] = useState("");

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const filteredCos = changeOrders.filter((c) => c.project_id === projectId);

  const totalClaimed = rows.reduce((sum, r) => sum + (r.claimed_eot_days ?? 0), 0);
  const totalApproved = rows.reduce(
    (sum, r) => sum + (r.approved_eot_days ?? 0),
    0
  );

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    params.set("page", "1");
    router.push(`/delays?${params.toString()}`);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    startTransition(async () => {
      const res = await createProjectDelayAction({
        projectId,
        recordType,
        title,
        description,
        causeCategory,
        issuedByName: issuedByName || null,
        startDate,
        awarenessDate,
        noticePeriodDays: Number.parseInt(noticePeriodDays, 10) || 28,
        claimedEotDays: Number.parseInt(claimedEotDays, 10) || 0,
        costImpactFlag,
        changeOrderId: canLinkChangeOrder ? changeOrderId || null : null,
      });
      if (!res.ok) {
        setFormError(res.message);
        return;
      }
      setCreateOpen(false);
      setTitle("");
      setDescription("");
      setIssuedByName("");
      setChangeOrderId("");
      if (res.id) router.push(`/delays/${res.id}`);
      else router.refresh();
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-foreground">
            <ClockAlert className="h-6 w-6 text-primary dark:text-accent" />
            <span>{tFieldQa("delays_title", locale)}</span>
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {tFieldQa("delays_subtitle", locale)}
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
            <span>{tFieldQa("new_delay", locale)}</span>
          </button>
        ) : null}
      </div>

      {/* Summary disclaimer banner */}
      {rows.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-muted/40 px-4 py-2.5 text-xs">
          <span className="font-medium text-muted-foreground">
            {tFieldQa("sum_concurrent_disclaimer", locale)}
          </span>
          <div className="flex items-center gap-4 tabular-nums">
            <span>
              {isRtl ? "مطالب به (الصفحة الحالية): " : "Claimed (this page): "}
              <strong className="text-foreground">
                {totalClaimed} {isRtl ? "يوم" : "d"}
              </strong>
            </span>
            <span>
              {isRtl ? "معتمد (الصفحة الحالية): " : "Approved (this page): "}
              <strong className="text-emerald-700 dark:text-emerald-300">
                {totalApproved} {isRtl ? "يوم" : "d"}
              </strong>
            </span>
          </div>
        </div>
      ) : null}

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
            {isRtl ? "كل الأنواع (SI/DE)" : "All Types (SI/DE)"}
          </option>
          {DELAY_RECORD_TYPES.map((t) => (
            <option key={t} value={t}>
              {isRtl
                ? DELAY_RECORD_TYPE_LABELS[t].ar
                : DELAY_RECORD_TYPE_LABELS[t].en}
            </option>
          ))}
        </select>

        <select
          value={searchParams.get("status") ?? ""}
          onChange={(e) => updateFilter("status", e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="">{isRtl ? "كل الحالات" : "All Statuses"}</option>
          {DELAY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {isRtl ? DELAY_STATUS_LABELS[s].ar : DELAY_STATUS_LABELS[s].en}
            </option>
          ))}
        </select>

        <select
          value={searchParams.get("cause") ?? ""}
          onChange={(e) => updateFilter("cause", e.target.value)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
        >
          <option value="">{isRtl ? "كل الأسباب" : "All Causes"}</option>
          {DELAY_CAUSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {isRtl ? DELAY_CAUSE_LABELS[c].ar : DELAY_CAUSE_LABELS[c].en}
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
          icon={ClockAlert}
          title={tFieldQa("no_delays_title", locale)}
          description={tFieldQa("no_delays_desc", locale)}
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
                  {isRtl ? "المرجع" : "Ref"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "المشروع" : "Project"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "العنوان والسبب" : "Title & Cause"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl ? "مهلة الإشعار" : "Notice Deadline"}
                </th>
                <th className="px-4 py-3 font-semibold">
                  {isRtl
                    ? "التمديد (مطالب / معتمد)"
                    : "EOT (Claimed / Approved)"}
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
                const statusMeta = DELAY_STATUS_LABELS[row.status];
                const urgency = getDelayNoticeUrgency(row, riyadhToday);
                return (
                  <tr key={row.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3 font-mono font-semibold text-foreground">
                      {row.reference_no}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {proj ? proj.project_code : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-foreground">{row.title}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {isRtl
                          ? DELAY_CAUSE_LABELS[row.cause_category].ar
                          : DELAY_CAUSE_LABELS[row.cause_category].en}
                      </p>
                    </td>
                    <td className="px-4 py-3 tabular-nums text-foreground">
                      <div>
                        {formatRiyadhDate(row.notice_due_date, undefined, locale)}
                      </div>
                      {urgency === "overdue" ? (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200">
                          <AlertTriangle className="h-3 w-3" />
                          {tFieldQa("notice_overdue_badge", locale)}
                        </span>
                      ) : urgency === "due_soon" ? (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200">
                          <AlertTriangle className="h-3 w-3" />
                          {tFieldQa("notice_due_soon_badge", locale)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-foreground">
                      {row.claimed_eot_days} /{" "}
                      {row.approved_eot_days === null ? "—" : row.approved_eot_days}{" "}
                      {isRtl ? "يوم" : "d"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
                      >
                        {isRtl ? statusMeta.ar : statusMeta.en}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/delays/${row.id}`}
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
            return `/delays?${params.toString()}`;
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
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-base font-bold text-foreground">
                {tFieldQa("new_delay", locale)}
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
                  <label className="mb-1 block font-semibold">
                    {isRtl ? "المشروع *" : "Project *"}
                  </label>
                  <select
                    required
                    value={projectId}
                    onChange={(e) => {
                      setProjectId(e.target.value);
                      setChangeOrderId("");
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

                <div>
                  <label className="mb-1 block font-semibold">
                    {isRtl ? "النوع *" : "Type *"}
                  </label>
                  <select
                    value={recordType}
                    onChange={(e) =>
                      setRecordType(e.target.value as DelayRecordType)
                    }
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="delay_event">
                      {isRtl ? "حدث تأخير (DE)" : "Delay Event (DE)"}
                    </option>
                    <option value="site_instruction">
                      {isRtl ? "توجيه موقعي (SI)" : "Site Instruction (SI)"}
                    </option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isRtl ? "العنوان *" : "Title *"}
                </label>
                <input
                  required
                  maxLength={250}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold">
                  {isRtl ? "الوصف *" : "Description *"}
                </label>
                <textarea
                  required
                  rows={3}
                  maxLength={4000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold">
                    {isRtl ? "سبب التأخير *" : "Cause Category *"}
                  </label>
                  <select
                    value={causeCategory}
                    onChange={(e) =>
                      setCauseCategory(e.target.value as DelayCauseCategory)
                    }
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    {DELAY_CAUSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {isRtl
                          ? DELAY_CAUSE_LABELS[c].ar
                          : DELAY_CAUSE_LABELS[c].en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {isRtl ? "الجهة المُصدِرة" : "Issued By"}
                  </label>
                  <input
                    value={issuedByName}
                    onChange={(e) => setIssuedByName(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold">
                    {isRtl ? "تاريخ البداية *" : "Start Date *"}
                  </label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {isRtl ? "تاريخ العلم *" : "Awareness Date *"}
                  </label>
                  <input
                    type="date"
                    required
                    value={awarenessDate}
                    onChange={(e) => setAwarenessDate(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold">
                    {isRtl ? "مهلة الإشعار (يوم)" : "Notice Period (days)"}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={noticePeriodDays}
                    onChange={(e) => setNoticePeriodDays(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold">
                    {isRtl ? "أيام التمديد المطالب بها" : "Claimed EOT Days"}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={claimedEotDays}
                    onChange={(e) => setClaimedEotDays(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={costImpactFlag}
                  onChange={(e) => setCostImpactFlag(e.target.checked)}
                />
                <span>
                  {isRtl
                    ? "يوجد أثر تكلفة محتمل"
                    : "Potential cost impact"}
                </span>
              </label>

              {canLinkChangeOrder && filteredCos.length > 0 ? (
                <div>
                  <label className="mb-1 block font-semibold">
                    {isRtl
                      ? "ربط بأمر تغيير (اختياري)"
                      : "Link to Change Order (optional)"}
                  </label>
                  <select
                    value={changeOrderId}
                    onChange={(e) => setChangeOrderId(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="">{isRtl ? "بدون ربط" : "Unlinked"}</option>
                    {filteredCos.map((co) => (
                      <option key={co.id} value={co.id}>
                        {co.co_number} — {co.description}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                disabled={isPending}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold hover:bg-muted"
              >
                {isRtl ? "إلغاء" : "Cancel"}
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-95 disabled:opacity-50"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>{isRtl ? "حفظ" : "Save"}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
