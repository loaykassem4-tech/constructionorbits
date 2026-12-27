import {
  getEvmIndexBadgeMeta,
  getLogStatusMeta,
  getProjectStatusMeta,
  getReviewStatusMeta,
} from "@/lib/format";

export function LogStatusBadge({ status }: { status: string | null | undefined }) {
  const meta = getLogStatusMeta(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
      {meta.label}
    </span>
  );
}

export function ReviewStatusBadge({
  status,
}: {
  status: string | null | undefined;
}) {
  const meta = getReviewStatusMeta(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
      {meta.label}
    </span>
  );
}

export function ProjectStatusBadge({
  status,
}: {
  status: string | null | undefined;
}) {
  const meta = getProjectStatusMeta(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
      {meta.label}
    </span>
  );
}

export function EvmIndexBadge({
  value,
  isBudgeted = true,
  title,
}: {
  value: number | null | undefined;
  isBudgeted?: boolean;
  title?: string;
}) {
  const meta = getEvmIndexBadgeMeta(value, { isBudgeted });
  return (
    <span
      title={
        title ??
        (!isBudgeted
          ? "الميزانية التقديرية (BAC) غير مُعدّة بعد (0 ر.س)"
          : undefined)
      }
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${meta.badgeClass}`}
    >
      {meta.label}
    </span>
  );
}
