import { SupplierInvoicesClient } from "@/components/SupplierInvoicesClient";
import { requirePermission } from "@/lib/auth";
import { getRiyadhTodayISO } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import type {
  PurchaseOrderLineRow,
  PurchaseOrderRow,
  SupplierInvoiceRow,
} from "@/lib/procurement-3way";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function SupplierInvoicesPage() {
  const user = await requirePermission("supplier_invoice:read", {
    nextPath: "/procurement/invoices",
  });
  const supabase = await createSupabaseServerClient();

  const [invsRes, posRes, poLinesRes, projectsRes] = await Promise.all([
    supabase
      .from("supplier_invoices")
      .select("*")
      .order("invoice_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("purchase_orders")
      .select("*")
      .in("status", ["issued", "partially_received", "received", "closed"])
      .order("created_at", { ascending: false }),
    supabase
      .from("purchase_order_lines")
      .select("*")
      .order("created_at", { ascending: true }),
    supabase
      .from("projects")
      .select("id, project_code, name")
      .order("project_code", { ascending: true }),
  ]);

  return (
    <SupplierInvoicesClient
      invoices={(invsRes.data ?? []) as SupplierInvoiceRow[]}
      purchaseOrders={(posRes.data ?? []) as PurchaseOrderRow[]}
      poLines={(poLinesRes.data ?? []) as PurchaseOrderLineRow[]}
      projects={
        (projectsRes.data ?? []) as Array<{
          id: string;
          project_code: string;
          name: string;
        }>
      }
      canWrite={hasPermission(user.role, "supplier_invoice:write")}
      todayIso={getRiyadhTodayISO()}
    />
  );
}
