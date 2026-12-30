import { PurchaseOrdersClient } from "@/components/PurchaseOrdersClient";
import { requirePermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import type { PurchaseOrderRow } from "@/lib/procurement-3way";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PurchaseOrdersPage() {
  const user = await requirePermission("po:read", {
    nextPath: "/procurement/purchase-orders",
  });
  const supabase = await createSupabaseServerClient();

  const [posRes, projectsRes, boqRes] = await Promise.all([
    supabase
      .from("purchase_orders")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("projects")
      .select("id, project_code, name, status")
      .order("project_code", { ascending: true }),
    supabase
      .from("boq_items")
      .select("id, project_id, item_code, title, unit, version_number")
      .order("item_code", { ascending: true }),
  ]);

  const projects = (projectsRes.data ?? []) as Array<{
    id: string;
    project_code: string;
    name: string;
    status: string;
  }>;

  // Keep only latest BOQ version per project
  const rawBoqs = (boqRes.data ?? []) as Array<{
    id: string;
    project_id: string;
    item_code: string;
    title: string;
    unit: string | null;
    version_number: number;
  }>;
  const maxVerByProj = new Map<string, number>();
  for (const b of rawBoqs) {
    const cur = maxVerByProj.get(b.project_id) ?? 0;
    if (b.version_number > cur) maxVerByProj.set(b.project_id, b.version_number);
  }
  const latestBoqs = rawBoqs.filter(
    (b) => b.version_number === maxVerByProj.get(b.project_id)
  );

  return (
    <PurchaseOrdersClient
      purchaseOrders={(posRes.data ?? []) as PurchaseOrderRow[]}
      projects={projects}
      boqOptions={latestBoqs}
      canWrite={hasPermission(user.role, "po:write")}
    />
  );
}
