"use client";

import { useState } from "react";
import Link from "next/link";
import { Award, ClipboardList, Info, Languages, ShieldCheck } from "lucide-react";
import { RoleMatrixPanel } from "@/components/RoleMatrixPanel";
import { TaskBoardClient } from "@/components/TaskBoardClient";
import { tTeam, type Locale } from "@/lib/i18n";
import type { UserRole } from "@/lib/permissions";
import type { TeamPageData } from "@/lib/team-data";

export function TeamPageClient({
  callerId,
  callerRole,
  todayIso,
  data,
}: {
  callerId: string;
  callerRole: UserRole;
  todayIso: string;
  data: TeamPageData;
}) {
  const canViewGovernance = callerRole === "admin" || callerRole === "pm";
  const [locale, setLocale] = useState<Locale>("ar");
  const [tab, setTab] = useState<"tasks" | "governance">("tasks");
  const isRtl = locale === "ar";

  return (
    <div className="space-y-6" dir={isRtl ? "rtl" : "ltr"}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {tTeam("page_title", locale)}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {tTeam("page_subtitle", locale)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/team/reviews"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
          >
            <Award className="h-4 w-4 text-primary dark:text-accent" />
            <span>{isRtl ? "تقييمات الأداء" : "Performance Reviews"}</span>
          </Link>
          <button
            type="button"
            onClick={() => setLocale((prev) => (prev === "ar" ? "en" : "ar"))}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
          >
            <Languages className="h-4 w-4 text-primary dark:text-accent" />
            <span>{tTeam("lang_toggle", locale)}</span>
          </button>
        </div>
      </div>

      {data.migrationPending ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <div>
            <p className="font-semibold">
              {tTeam("migration_pending_title", locale)}
            </p>
            <p className="mt-0.5 text-xs opacity-90">
              {tTeam("migration_pending_desc", locale)}
            </p>
          </div>
        </div>
      ) : null}

      {/* Tabs */}
      {canViewGovernance ? (
        <div className="flex flex-wrap gap-2 border-b border-border pb-3">
          <button
            type="button"
            onClick={() => setTab("tasks")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              tab === "tasks"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "border border-border bg-card text-foreground hover:bg-muted"
            }`}
          >
            <ClipboardList className="h-4 w-4" />
            <span>{tTeam("tab_tasks", locale)}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("governance")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              tab === "governance"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "border border-border bg-card text-foreground hover:bg-muted"
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{tTeam("tab_governance", locale)}</span>
          </button>
        </div>
      ) : null}

      {tab === "governance" && canViewGovernance ? (
        <RoleMatrixPanel
          locale={locale}
          callerRole={callerRole}
          users={data.users}
          reportingLines={data.reportingLines}
          projectAssignments={data.projectAssignments}
          projects={data.projects}
        />
      ) : (
        <TaskBoardClient
          locale={locale}
          callerId={callerId}
          callerRole={callerRole}
          todayIso={todayIso}
          tasks={data.tasks}
          users={data.users}
          projects={data.projects}
          boqItems={data.boqItems}
        />
      )}
    </div>
  );
}
