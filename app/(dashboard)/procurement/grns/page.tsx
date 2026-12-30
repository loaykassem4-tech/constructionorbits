import { GrnsClient } from "@/components/GrnsClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayISO } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import type { AssignedPoLineForGrn, GrnRow } from "@/lib/procurement-3way";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function GrnsPage() {
  const user = await requirePermission("grn:read", {
    nextPath: "/procurement/grns",
  });
  const supabase = await createSupabaseServerClient();

  // Strictly price-free queries: safe for site_engineer (assigned projects only, zero SAR)
  const [grnsRes, projectsRes, poLinesRes] = await Promise.all([
    supabase
      .from("goods_receipt_notes")
      .select("*")
      .order("received_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.rpc("get_daily_log_projects"),
    supabase.rpc("get_assigned_po_lines_for_grn"),
  ]);

  const projects = (projectsRes.data ?? []) as Array<{
    id: string;
    project_code: string;
    name: string;
  }>;

  return (
    <GrnsClient
      grns={(grnsRes.data ?? []) as GrnRow[]}
      projects={projects}
      poLines={(poLinesRes.data ?? []) as AssignedPoLineForGrn[]}
      canWrite={hasPermission(user.role, "grn:write")}
      todayIso={getRiyadhTodayISO()}
    />
  );
}
