import Link from "next/link";
import { notFound } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { DelayDetailClient } from "@/components/DelayDetailClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayIso, type ProjectDelayRow } from "@/lib/field-qa-types";
import { isValidUuid } from "@/lib/format";
import { tFieldQa } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function DelayDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const profile = await requirePermission("delays:read");
  const role = profile.role;
  const userId = profile.id;
  const { id } = await params;

  if (!isValidUuid(id)) {
    notFound();
  }

  const supabase = await createSupabaseServerClient();
  const [{ data, error }, projectsRes] = await Promise.all([
    supabase.from("project_delays").select("*").eq("id", id).maybeSingle(),
    supabase.rpc("get_daily_log_projects"),
  ]);

  if (error || !data) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border bg-card p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-amber-600" />
        <h1 className="mt-3 text-base font-bold text-foreground">
          {tFieldQa("permission_denied_title")}
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          {tFieldQa("permission_denied_desc")}
        </p>
        <Link
          href="/delays"
          className="mt-4 inline-flex rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
        >
          العودة إلى سجل التأخيرات والتمديد
        </Link>
      </div>
    );
  }

  const row = data as ProjectDelayRow;
  const projects = (projectsRes.data ?? []) as Array<{
    id: string;
    project_code: string;
    name: string;
  }>;
  const proj = projects.find((p) => p.id === row.project_id);
  const projectLabel = proj ? `${proj.project_code} — ${proj.name}` : row.project_id;

  let linkedChangeOrderLabel: string | null = null;
  if (role !== "site_engineer" && row.change_order_id) {
    const { data: co } = await supabase
      .from("change_orders")
      .select("co_number, description")
      .eq("id", row.change_order_id)
      .maybeSingle();
    if (co) {
      linkedChangeOrderLabel = `${co.co_number} — ${co.description}`;
    }
  }

  return (
    <DelayDetailClient
      row={row}
      projectLabel={projectLabel}
      linkedChangeOrderLabel={linkedChangeOrderLabel}
      currentUserId={userId}
      userRole={role}
      riyadhToday={getRiyadhTodayIso()}
    />
  );
}
