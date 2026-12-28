import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  calculateFieldExpenseVat,
  computeCustodyBalance,
  willExceedCustodyBalance,
} from "../lib/custodies";
import { hasPermission, USER_ROLES } from "../lib/permissions";

describe("Phase 3 — Field Expense VAT Modes (inclusive / exclusive / exempt)", () => {
  it("calculates inclusive 15% VAT (gross = input, net = gross/1.15, vat = gross-net)", () => {
    const res = calculateFieldExpenseVat(1150, "inclusive", 15);
    expect(res.grossAmount).toBe(1150);
    expect(res.netAmount).toBe(1000);
    expect(res.vatAmount).toBe(150);
    expect(res.vatPct).toBe(15);
  });

  it("calculates exclusive 15% VAT (net = input, vat = net*0.15, gross = net+vat)", () => {
    const res = calculateFieldExpenseVat(1000, "exclusive", 15);
    expect(res.netAmount).toBe(1000);
    expect(res.vatAmount).toBe(150);
    expect(res.grossAmount).toBe(1150);
  });

  it("calculates exempt VAT (vat_pct = 0, vat_amount = 0, net = gross)", () => {
    const res = calculateFieldExpenseVat(750, "exempt", 15);
    expect(res.vatPct).toBe(0);
    expect(res.vatAmount).toBe(0);
    expect(res.netAmount).toBe(750);
    expect(res.grossAmount).toBe(750);
  });

  it("supports custom editable VAT percentage", () => {
    const res = calculateFieldExpenseVat(1050, "inclusive", 5);
    expect(res.netAmount).toBe(1000);
    expect(res.vatAmount).toBe(50);
    expect(res.grossAmount).toBe(1050);
  });
});

describe("Phase 3 — Custody Balance & Overdraft (Option A)", () => {
  it("computes real-time custody balance and flags negative balance as due to holder", () => {
    const bal = computeCustodyBalance([
      { txType: "advance_issued", direction: "in", amount: 5000 },
      { txType: "field_expense", direction: "out", amount: 2300 },
      { txType: "payroll_settlement", direction: "out", amount: 3000 },
    ]);
    expect(bal.totalIssued).toBe(5000);
    expect(bal.totalSpentAndSettled).toBe(5300);
    expect(bal.currentBalance).toBe(-300);
    expect(bal.isNegativeBalance).toBe(true);
    expect(willExceedCustodyBalance(500, 700)).toBe(true);
    expect(willExceedCustodyBalance(500, 400)).toBe(false);
  });
});

describe("Phase 3 — Strict RBAC & Migration Contracts (Cash-Only Payroll Settlement)", () => {
  it("allows custodies:read/write ONLY for admin, pm, finance and blocks tech_office, procurement, site_engineer", () => {
    const allowed = new Set(["admin", "pm", "finance"]);
    for (const role of USER_ROLES) {
      expect(hasPermission(role, "custodies:read")).toBe(allowed.has(role));
      expect(hasPermission(role, "custodies:write")).toBe(allowed.has(role));
    }
  });

  it("ensures record_payroll_payment NEVER inserts into actual_costs and migration enforces security_invoker", () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        "supabase/migrations/20261228000009_custodies_payment_source.sql"
      ),
      "utf8"
    );
    expect(sql).toContain("security_invoker = true");
    expect(sql).toContain("trg_custody_ledger_append_only");
    expect(sql).toContain("v_custody_holder_balances");
    expect(sql).not.toMatch(/ALTER TABLE public\.ipc_certificates/i);

    const payrollFnStart = sql.indexOf(
      "CREATE OR REPLACE FUNCTION public.record_payroll_payment"
    );
    expect(payrollFnStart).toBeGreaterThan(-1);
    const payrollFnBody = sql.slice(payrollFnStart);
    expect(payrollFnBody).not.toMatch(/INSERT INTO public\.actual_costs/i);
  });
});
