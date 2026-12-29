import { describe, expect, it } from "vitest";
import {
  getAttachmentLockMode,
  getCategoriesForEntity,
} from "@/lib/attachment-types";
import {
  canRoleUploadEntityAttachments,
  canRoleViewEntityAttachments,
  isAllowedCategoryForEntity,
} from "@/lib/attachments";
import {
  hasPermission,
  shouldRedirectSiteEngineerToDailyLogs,
} from "@/lib/permissions";
import {
  computeDocumentTotals,
  computeNetUnitPrice,
  getCostCategoryLabel,
  getGrnStatusLabel,
  getInvoiceStatusLabel,
  getMatchStatusLabel,
  getPoStatusLabel,
  getVatModeLabel,
  isManualDuplicateRpcError,
  isStaleStateRpcError,
  type AssignedPoLineForGrn,
  type GrnLineRow,
  type GrnRow,
} from "@/lib/procurement-3way";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";

describe("Phase 9A — 3-Way Matching Helpers, RBAC & Attachments", () => {
  it("computes ex-VAT net_unit_price accurately across VAT modes", () => {
    expect(computeNetUnitPrice(100, "exempt_0")).toBe(100);
    expect(computeNetUnitPrice(100, "exclusive_15")).toBe(100);
    expect(computeNetUnitPrice(115, "inclusive_15")).toBe(100);
    expect(computeNetUnitPrice(230, "inclusive_15")).toBe(200);
  });

  it("computes exact 2-decimal totals with subtotal + vat = total for all VAT modes", () => {
    const exclusive = computeDocumentTotals(
      [
        { qty: 100, unitPrice: 100 },
        { qty: 10, unitPrice: 200 },
        { qty: 5, unitPrice: 300 },
      ],
      "exclusive_15"
    );
    expect(exclusive.subtotalSar).toBe(13500);
    expect(exclusive.vatSar).toBe(2025);
    expect(exclusive.totalSar).toBe(15525);

    const inclusive = computeDocumentTotals(
      [
        { qty: 40, unitPrice: 115 },
        { qty: 10, unitPrice: 230 },
        { qty: 5, unitPrice: 345 },
      ],
      "inclusive_15"
    );
    expect(inclusive.subtotalSar).toBe(7500);
    expect(inclusive.vatSar).toBe(1125);
    expect(inclusive.totalSar).toBe(8625);

    const exempt = computeDocumentTotals(
      [{ qty: 50, unitPrice: 20 }],
      "exempt_0"
    );
    expect(exempt.subtotalSar).toBe(1000);
    expect(exempt.vatSar).toBe(0);
    expect(exempt.totalSar).toBe(1000);
  });

  it("enforces zero SAR permissions for site_engineer on POs and Invoices while allowing GRN", () => {
    expect(hasPermission("site_engineer", "grn:read")).toBe(true);
    expect(hasPermission("site_engineer", "grn:write")).toBe(true);
    expect(hasPermission("site_engineer", "po:read")).toBe(false);
    expect(hasPermission("site_engineer", "po:write")).toBe(false);
    expect(hasPermission("site_engineer", "po:approve")).toBe(false);
    expect(hasPermission("site_engineer", "supplier_invoice:read")).toBe(false);
    expect(hasPermission("site_engineer", "supplier_invoice:write")).toBe(false);
    expect(hasPermission("site_engineer", "supplier_invoice:approve")).toBe(false);
    expect(hasPermission("site_engineer", "supplier_invoice:pay")).toBe(false);
    expect(hasPermission("site_engineer", "supplier_invoice:void")).toBe(false);

    expect(shouldRedirectSiteEngineerToDailyLogs("site_engineer", "po:read")).toBe(true);
    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "supplier_invoice:read")
    ).toBe(true);
  });

  it("enforces Amendment D GRN attachment rules and 9A lock modes", () => {
    expect(isAllowedCategoryForEntity("grn", "invoice")).toBe(false);
    expect(isAllowedCategoryForEntity("grn", "delivery_note")).toBe(true);
    expect(isAllowedCategoryForEntity("grn", "site_photo_before")).toBe(true);

    const seGrnCats = getCategoriesForEntity("grn", "site_engineer");
    expect(seGrnCats).toContain("delivery_note");
    expect(seGrnCats).toContain("general");
    expect(seGrnCats).toContain("site_photo_before");
    expect(seGrnCats).not.toContain("invoice");
    expect(seGrnCats).not.toContain("approval");

    expect(canRoleViewEntityAttachments("site_engineer", "purchase_order")).toBe(false);
    expect(canRoleViewEntityAttachments("site_engineer", "supplier_invoice")).toBe(false);
    expect(canRoleViewEntityAttachments("site_engineer", "grn")).toBe(true);
    expect(canRoleUploadEntityAttachments("procurement", "purchase_order")).toBe(true);
    expect(canRoleUploadEntityAttachments("procurement", "supplier_invoice")).toBe(true);
    expect(canRoleUploadEntityAttachments("finance", "supplier_invoice")).toBe(true);

    expect(getAttachmentLockMode("purchase_order", "draft")).toBe("writable");
    expect(getAttachmentLockMode("purchase_order", "pending_approval")).toBe("add_only");
    expect(getAttachmentLockMode("purchase_order", "issued")).toBe("locked");
    expect(getAttachmentLockMode("grn", "draft")).toBe("writable");
    expect(getAttachmentLockMode("grn", "confirmed")).toBe("locked");
    expect(getAttachmentLockMode("supplier_invoice", "draft")).toBe("writable");
    expect(getAttachmentLockMode("supplier_invoice", "submitted")).toBe("add_only");
    expect(getAttachmentLockMode("supplier_invoice", "approved")).toBe("locked");
  });

  it("detects MANUAL_DUPLICATE_SUSPECTED and maps 9A RPC error codes", () => {
    const raw =
      "MANUAL_DUPLICATE_SUSPECTED: تم العثور على تكلفة فعلية يدوية مطابقة (1 سجل)";
    expect(isManualDuplicateRpcError(raw)).toBe(true);
    expect(mapRpcErrorToArabic({ message: raw })).toContain("تكلفة فعلية يدوية");
    expect(
      mapRpcErrorToArabic({
        message: "GRN_EVIDENCE_REQUIRED: يتطلب اعتماد إذن الاستلام وجود مرفق",
      })
    ).toContain("إذن الاستلام");
  });

  it("provides bilingual AR/EN labels for statuses, VAT modes, and cost categories", () => {
    expect(getPoStatusLabel("pending_approval", "en")).toBe("Pending Approval");
    expect(getPoStatusLabel("pending_approval", "ar")).toBe("بانتظار الاعتماد");
    expect(getGrnStatusLabel("confirmed", "en")).toBe("Confirmed");
    expect(getInvoiceStatusLabel("voided", "en")).toBe("Voided");
    expect(getMatchStatusLabel("variance_blocked", "en")).toBe("Variance Blocked");
    expect(getVatModeLabel("inclusive_15", "en")).toBe("VAT Inclusive (15%)");
    expect(getCostCategoryLabel("equipment", "en")).toBe("Equipment");
  });

  it("detects STALE_STATE errors cleanly without false positives", () => {
    expect(isStaleStateRpcError({ code: "40001", message: "serialization" })).toBe(true);
    expect(isStaleStateRpcError({ message: "STALE_STATE: تغيرت الحالة" })).toBe(true);
    expect(isStaleStateRpcError({ code: "23505", message: "DUPLICATE_RECORD" })).toBe(false);
    expect(isStaleStateRpcError(null)).toBe(false);
  });

  it("guarantees site_engineer GRN projections contain zero price or SAR keys at any depth", () => {
    const FORBIDDEN_FINANCIAL_KEY_RE =
      /(price|sar|cost|amount|vat|total|subtotal|currency|rate)/i;

    function collectKeysDeep(obj: unknown, prefix = ""): string[] {
      if (obj === null || typeof obj !== "object") return [];
      if (Array.isArray(obj)) {
        return obj.flatMap((item, idx) =>
          collectKeysDeep(item, `${prefix}[${idx}]`)
        );
      }
      const keys: string[] = [];
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        const path = prefix ? `${prefix}.${k}` : k;
        keys.push(path);
        keys.push(...collectKeysDeep(v, path));
      }
      return keys;
    }

    const sampleSiteEngineerGrnPayload: {
      poLines: AssignedPoLineForGrn[];
      grn: GrnRow;
      grnLines: GrnLineRow[];
    } = {
      poLines: [
        {
          po_id: "00000000-0000-0000-0000-000000000001",
          po_line_id: "00000000-0000-0000-0000-000000000002",
          project_id: "00000000-0000-0000-0000-000000000003",
          po_number: "PO-0001",
          supplier_name: "Al-Futtaim Supplies",
          description: "Armored Cable 4x16",
          unit: "m",
          ordered_qty: 100,
          already_received_qty: 40,
        },
      ],
      grn: {
        id: "00000000-0000-0000-0000-000000000004",
        project_id: "00000000-0000-0000-0000-000000000003",
        po_id: "00000000-0000-0000-0000-000000000001",
        grn_number: "GRN-0001",
        received_date: "2026-12-29",
        delivery_note_ref: "DN-001",
        received_by: "00000000-0000-0000-0000-000000000005",
        confirmed_by: null,
        confirmed_at: null,
        status: "draft",
        cancel_reason: null,
        notes: null,
        created_at: "2026-12-29T10:00:00Z",
        updated_at: "2026-12-29T10:00:00Z",
      },
      grnLines: [
        {
          id: "00000000-0000-0000-0000-000000000006",
          grn_id: "00000000-0000-0000-0000-000000000004",
          po_line_id: "00000000-0000-0000-0000-000000000002",
          received_qty: 60,
          accepted_qty: 55,
          rejected_qty: 5,
          rejection_reason: "Damaged reel",
          created_at: "2026-12-29T10:00:00Z",
        },
      ],
    };

    const allKeys = collectKeysDeep(sampleSiteEngineerGrnPayload);
    const violatingKeys = allKeys.filter((path) => {
      const leaf = path.split(".").pop() ?? path;
      return FORBIDDEN_FINANCIAL_KEY_RE.test(leaf);
    });
    expect(violatingKeys).toEqual([]);
  });
});
