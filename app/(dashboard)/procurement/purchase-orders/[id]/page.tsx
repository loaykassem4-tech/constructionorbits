import { notFound } from "next/navigation";
import { PurchaseOrderDetailClient } from "@/components/PurchaseOrderDetailClient";
import { requirePermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import type {
  PurchaseOrderLineRow,
  PurchaseOrderRow,
} from "@/lib/procurement-3way";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PurchaseOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("po:read");
  const { id } = await params;
  if (!isValidUuid(id)) notFound();

  const supabase = await createSupabaseServerClient();
  const [poRes, linesRes] = await Promise.all([
    supabase.from("purchase_orders").select("*").eq("id", id).maybeSingle(),
    supabase
      .from("purchase_order_lines")
      .select("*")
      .eq("po_id", id)
      .order("created_at", { ascending: true }),
  ]);

  if (poRes.error || !poRes.data) notFound();
  const po = poRes.data as PurchaseOrderRow;

  const { data: proj } = await supabase
    .from("projects")
    .select("project_code, name")
    .eq("id", po.project_id)
    .maybeSingle();

  const projectLabel = proj
    ? `${proj.project_code} — ${proj.name}`
    : po.project_id;

  return (
    <PurchaseOrderDetailClient
      po={po}
      lines={(linesRes.data ?? []) as PurchaseOrderLineRow[]}
      projectLabel={projectLabel}
      currentUserId={user.id}
      userRole={user.role}
      canWrite={hasPermission(user.role, "po:write")}
      canApprove={hasPermission(user.role, "po:approve")}
    />
  );
}
