import { describe, expect, it } from "vitest";
import {
  hasPermission,
  shouldRedirectSiteEngineerToDailyLogs,
  type UserRole,
} from "@/lib/permissions";
import {
  buildSubcontractorLedgerGroups,
  getPurchaseOrderPrintWatermark,
  getSubcontractIpcPrintWatermark,
  normalizeLedgerRow,
  sumLedgerTotals,
} from "@/lib/subcontractor-ledger";

describe("Phase 11A-1 — Subcontractor Ledger, Manual Grouping & Official Prints", () => {
  it("groups linked contracts per subcontractor and never auto-matches unlinked contracts by name", () => {
    const rows = [
      normalizeLedgerRow({
        contract_id: "c1",
        project_id: "p1",
        project_code: "P-01",
        project_name: "Tower A",
        contract_no: "SC-0001",
        contract_status: "active",
        subcontractor_id: "sub-1",
        subcontractor_name_ar: "شركة الأفق",
        subcontractor_name_en: "Horizon Co",
        contract_subcontractor_name: "شركة الأفق",
        original_contract_value_sar: 100000,
        approved_vos_sar: 15000,
        revised_contract_value_sar: 115000,
        total_advance_paid_sar: 10000,
        total_advance_recovered_sar: 4000,
        advance_balance_sar: 6000,
        total_retention_held_sar: 5000,
        total_retention_released_sar: 1000,
        retention_balance_sar: 4000,
        certified_gross_sar: 50000,
        certified_net_payable_sar: 47150,
        paid_net_payable_sar: 30000,
        balance_due_sar: 17150,
      }),
      normalizeLedgerRow({
        contract_id: "c2",
        project_id: "p2",
        project_code: "P-02",
        project_name: "Tower B",
        contract_no: "SC-0002",
        contract_status: "active",
        subcontractor_id: "sub-1",
        subcontractor_name_ar: "شركة الأفق",
        subcontractor_name_en: "Horizon Co",
        contract_subcontractor_name: "Horizon Old Text",
        original_contract_value_sar: 50000,
        approved_vos_sar: 0,
        revised_contract_value_sar: 50000,
        total_advance_paid_sar: 5000,
        total_advance_recovered_sar: 5000,
        advance_balance_sar: 0,
        total_retention_held_sar: 2500,
        total_retention_released_sar: 0,
        retention_balance_sar: 2500,
        certified_gross_sar: 25000,
        certified_net_payable_sar: 20125,
        paid_net_payable_sar: 20125,
        balance_due_sar: 0,
      }),
      // Two unlinked contracts with the EXACT SAME text name must stay separate!
      normalizeLedgerRow({
        contract_id: "c3",
        project_id: "p1",
        project_code: "P-01",
        project_name: "Tower A",
        contract_no: "SC-0003",
        contract_status: "active",
        subcontractor_id: null,
        contract_subcontractor_name: "شركة الأفق",
        original_contract_value_sar: 20000,
        revised_contract_value_sar: 20000,
      }),
      normalizeLedgerRow({
        contract_id: "c4",
        project_id: "p2",
        project_code: "P-02",
        project_name: "Tower B",
        contract_no: "SC-0004",
        contract_status: "active",
        subcontractor_id: null,
        contract_subcontractor_name: "شركة الأفق",
        original_contract_value_sar: 30000,
        revised_contract_value_sar: 30000,
      }),
    ];

    const groups = buildSubcontractorLedgerGroups(rows);
    expect(groups).toHaveLength(3);

    const linked = groups.find((g) => g.isLinked);
    expect(linked).toBeDefined();
    expect(linked?.contracts).toHaveLength(2);
    expect(linked?.totals.revised_contract_value_sar).toBe(165000);
    expect(linked?.totals.certified_net_payable_sar).toBe(67275);
    expect(linked?.totals.paid_net_payable_sar).toBe(50125);
    expect(linked?.totals.balance_due_sar).toBe(17150);
    expect(linked?.totals.advance_balance_sar).toBe(6000);
    expect(linked?.totals.retention_balance_sar).toBe(6500);

    const unlinked = groups.filter((g) => !g.isLinked);
    expect(unlinked).toHaveLength(2);
    expect(unlinked.map((g) => g.contracts[0].contract_no).sort()).toEqual([
      "SC-0003",
      "SC-0004",
    ]);

    const grand = sumLedgerTotals(rows);
    expect(grand.revised_contract_value_sar).toBe(215000);
    expect(grand.contract_count).toBe(4);
  });

  it("applies DRAFT watermark only to non-approved POs and Subcontractor IPCs", () => {
    expect(getPurchaseOrderPrintWatermark("draft", "en")).toBe("DRAFT");
    expect(getPurchaseOrderPrintWatermark("pending_approval", "ar")).toContain(
      "DRAFT"
    );
    expect(getPurchaseOrderPrintWatermark("cancelled", "en")).toBe("DRAFT");
    expect(getPurchaseOrderPrintWatermark("issued", "en")).toBeNull();
    expect(getPurchaseOrderPrintWatermark("partially_received", "ar")).toBeNull();
    expect(getPurchaseOrderPrintWatermark("received", "en")).toBeNull();
    expect(getPurchaseOrderPrintWatermark("closed", "ar")).toBeNull();

    expect(getSubcontractIpcPrintWatermark("draft", "en")).toBe("DRAFT");
    expect(getSubcontractIpcPrintWatermark("submitted", "ar")).toContain("DRAFT");
    expect(getSubcontractIpcPrintWatermark("rejected", "en")).toBe("DRAFT");
    expect(getSubcontractIpcPrintWatermark("voided", "en")).toBe("DRAFT");
    expect(getSubcontractIpcPrintWatermark("approved", "en")).toBeNull();
    expect(getSubcontractIpcPrintWatermark("paid", "ar")).toBeNull();
  });

  it("enforces strict RBAC for Subcontractor Master/Ledger and Official Prints", () => {
    const roles: UserRole[] = [
      "admin",
      "pm",
      "tech_office",
      "finance",
      "procurement",
      "site_engineer",
    ];

    const expectedLedger: Record<UserRole, boolean> = {
      admin: true,
      pm: true,
      finance: true,
      tech_office: false,
      procurement: false,
      site_engineer: false,
    };

    const expectedPoPrint: Record<UserRole, boolean> = {
      admin: true,
      pm: true,
      procurement: true,
      finance: true,
      tech_office: false,
      site_engineer: false,
    };

    for (const role of roles) {
      expect(hasPermission(role, "subcontractors:manage")).toBe(
        expectedLedger[role]
      );
      expect(hasPermission(role, "subcontractors:ledger")).toBe(
        expectedLedger[role]
      );
      expect(hasPermission(role, "print:subcontract_ipc")).toBe(
        expectedLedger[role]
      );
      expect(hasPermission(role, "print:purchase_order")).toBe(
        expectedPoPrint[role]
      );
    }

    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "subcontractors:ledger")
    ).toBe(true);
    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "print:purchase_order")
    ).toBe(true);
    expect(
      shouldRedirectSiteEngineerToDailyLogs("site_engineer", "print:subcontract_ipc")
    ).toBe(true);
  });
});
