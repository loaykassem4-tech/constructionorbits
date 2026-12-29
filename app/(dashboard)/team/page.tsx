import { ErrorBanner } from "@/components/ErrorBanner";
import { TeamPageClient } from "@/components/TeamPageClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayISO } from "@/lib/format";
import { getTeamPageData } from "@/lib/team-data";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const user = await requirePermission("overview:view", { nextPath: "/team" });
  const todayIso = getRiyadhTodayISO();
  const data = await getTeamPageData(user);

  if (data.error) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          الفريق والمهام
        </h1>
        <ErrorBanner message={data.error} />
      </div>
    );
  }

  return (
    <TeamPageClient
      callerId={user.id}
      callerRole={user.role}
      todayIso={todayIso}
      data={data}
    />
  );
}
