import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function Pagination({
  currentPage,
  totalCount,
  pageSize,
  buildHref,
}: {
  currentPage: number;
  totalCount: number;
  pageSize: number;
  buildHref: (page: number) => string;
}) {
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  if (totalPages <= 1) return null;

  const hasPrev = currentPage > 1;
  const hasNext = currentPage < totalPages;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
      <p className="text-muted-foreground">
        صفحة <span className="font-semibold text-foreground tabular-nums">{currentPage}</span>{" "}
        من <span className="font-semibold text-foreground tabular-nums">{totalPages}</span>{" "}
        <span className="text-muted-foreground tabular-nums">({totalCount} سجل)</span>
      </p>
      <div className="flex items-center gap-2">
        {hasPrev ? (
          <Link
            href={buildHref(currentPage - 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
          >
            <ChevronRight className="h-4 w-4" />
            السابق
          </Link>
        ) : (
          <span className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg border border-border/60 bg-muted/50 px-3 py-1.5 text-sm font-medium text-muted-foreground opacity-60">
            <ChevronRight className="h-4 w-4" />
            السابق
          </span>
        )}

        {hasNext ? (
          <Link
            href={buildHref(currentPage + 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
          >
            التالي
            <ChevronLeft className="h-4 w-4" />
          </Link>
        ) : (
          <span className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg border border-border/60 bg-muted/50 px-3 py-1.5 text-sm font-medium text-muted-foreground opacity-60">
            التالي
            <ChevronLeft className="h-4 w-4" />
          </span>
        )}
      </div>
    </div>
  );
}
