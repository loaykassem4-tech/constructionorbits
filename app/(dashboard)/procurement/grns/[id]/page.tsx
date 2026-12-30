import { notFound } from "next/navigation";
import { GrnDetailClient } from "@/components/GrnDetailClient";
import { requirePermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import type {
  AssignedPoLineForGrn,
  GrnLineRow,
  GrnRow,
} from "@/lib/procurement-3way";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function GrnDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("grn:read");
  const { id } = await params;
  if (!isValidUuid(id)) notFound();

  const supabase = await createSupabaseServerClient();

  // Strictly price-free queries — NEVER reads SAR columns
  const [grnRes, linesRes, projectsRes, poLinesRes] = await Promise.all([
    supabase.from("goods_receipt_notes").select("*").eq("id", id).maybeSingle(),
    supabase
      .from("goods_receipt_lines")
      .select("*")
      .eq("grn_id", id)
      .order("created_at", { ascending: true }),
    supabase.rpc("get_daily_log_projects"),
    supabase.rpc("get_assigned_po_lines_for_grn"),
  ]);

  if (grnRes.error || !grnRes.data) notFound();
  const grn = grnRes.data as GrnRow;
  const projects = (projectsRes.data ?? []) as Array<{
    id: string;
    project_code: string;
    name: string;
  }>;
  const proj = projects.find((p) => p.id === grn.project_id);
  const projectLabel = proj ? `${proj.project_code} — ${proj.name}` : grn.project_id;

  const assignedLines = (poLinesRes.data ?? []) as AssignedPoLineForGrn[];
  const lineMetaMap: Record<
    string,
    { po_number: string; supplier_name: string; description: string; unit: string; ordered_qty: number }
  > = {};
  for (const pl of assignedLines) {
    lineMetaMap[pl.po_line_id] = {
      po_number: pl.po_number,
      supplier_name: pl.supplier_name,
      description: pl.description,
      unit: pl.unit,
      ordered_qty: pl.ordered_qty,
    };
  }

  return (
    <GrnDetailClient
      grn={grn}
      lines={(linesRes.data ?? []) as GrnLineRow[]}
      lineMetaMap={lineMetaMap}
      projectLabel={projectLabel}
      currentUserId={user.id}
      userRole={user.role}
      canWrite={hasPermission(user.role, "grn:write")}
      canCancelConfirmed={user.role === "admin" || user.role === "pm"}
    />
  );
}
