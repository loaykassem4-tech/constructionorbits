import { notFound } from "next/navigation";
import { SupplierInvoiceDetailClient } from "@/components/SupplierInvoiceDetailClient";
import { requirePermission } from "@/lib/auth";
import { isValidUuid } from "@/lib/format";
import { hasPermission } from "@/lib/permissions";
import type {
  PurchaseOrderLineRow,
  PurchaseOrderRow,
  SupplierInvoiceLineRow,
  SupplierInvoiceRow,
} from "@/lib/procurement-3way";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function SupplierInvoiceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("supplier_invoice:read");
  const { id } = await params;
  if (!isValidUuid(id)) notFound();

  const supabase = await createSupabaseServerClient();

  const [invRes, invLinesRes] = await Promise.all([
    supabase.from("supplier_invoices").select("*").eq("id", id).maybeSingle(),
    supabase
      .from("supplier_invoice_lines")
      .select("*")
      .eq("invoice_id", id)
      .order("created_at", { ascending: true }),
  ]);

  if (invRes.error || !invRes.data) notFound();
  const invoice = invRes.data as SupplierInvoiceRow;

  const [poRes, poLinesRes, projRes] = await Promise.all([
    supabase
      .from("purchase_orders")
      .select("*")
      .eq("id", invoice.po_id)
      .maybeSingle(),
    supabase
      .from("purchase_order_lines")
      .select("*")
      .eq("po_id", invoice.po_id),
    supabase
      .from("projects")
      .select("project_code, name")
      .eq("id", invoice.project_id)
      .maybeSingle(),
  ]);

  const po = (poRes.data ?? null) as PurchaseOrderRow | null;
  const projectLabel = projRes.data
    ? `${projRes.data.project_code} — ${projRes.data.name}`
    : invoice.project_id;

  return (
    <SupplierInvoiceDetailClient
      invoice={invoice}
      lines={(invLinesRes.data ?? []) as SupplierInvoiceLineRow[]}
      po={po}
      poLines={(poLinesRes.data ?? []) as PurchaseOrderLineRow[]}
      projectLabel={projectLabel}
      currentUserId={user.id}
      userRole={user.role}
      canWrite={hasPermission(user.role, "supplier_invoice:write")}
      canApprove={hasPermission(user.role, "supplier_invoice:approve")}
      canPay={hasPermission(user.role, "supplier_invoice:pay")}
      canVoid={hasPermission(user.role, "supplier_invoice:void")}
    />
  );
}
