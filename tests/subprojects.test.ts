import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildProjectHierarchyGroups,
  computeEvmFromSums,
  computePortfolioTotalsWithoutDoubleCounting,
  computeProjectRollup,
  validateSubprojectAssignment,
} from "../lib/subprojects";
import { mapRpcErrorToArabic } from "../lib/rpc-errors";
import type { ProjectEvmItem } from "../lib/types";

function makeProject(
  overrides: Partial<ProjectEvmItem> & { id: string; project_code: string; name: string }
): ProjectEvmItem {
  return {
    location: null,
    baseline_start_date: null,
    baseline_end_date: null,
    status: "active",
    parent_project_id: null,
    total_contract_value: null,
    total_budget_bac: null,
    total_pv: null,
    total_ev: null,
    total_ac: null,
    cost_variance_cv: null,
    schedule_variance_sv: null,
    cpi: null,
    spi: null,
    eac: null,
    ...overrides,
  };
}

describe("Phase 1 — Sub-projects Hierarchy Depth Constraints (Both Directions)", () => {
  const nodes = [
    { id: "root-1", parent_project_id: null },
    { id: "sub-1", parent_project_id: "root-1" },
    { id: "root-2", parent_project_id: null },
  ];

  it("blocks linking a project to itself", () => {
    const res = validateSubprojectAssignment(nodes, "root-2", "root-2");
    expect(res.ok).toBe(false);
    expect(res.code).toBe("SELF_PARENT_FORBIDDEN");
  });

  it("blocks adding a sub-project under another sub-project (no level 2)", () => {
    const res = validateSubprojectAssignment(nodes, "new-proj", "sub-1");
    expect(res.ok).toBe(false);
    expect(res.code).toBe("SUBPROJECT_DEPTH_EXCEEDED");
  });

  it("blocks turning a parent project that has sub-projects into a sub-project (reverse direction)", () => {
    const res = validateSubprojectAssignment(nodes, "root-1", "root-2");
    expect(res.ok).toBe(false);
    expect(res.code).toBe("PARENT_HAS_SUBPROJECTS");
  });

  it("blocks assigning a non-existent parent project", () => {
    const res = validateSubprojectAssignment(nodes, "root-2", "missing-id");
    expect(res.ok).toBe(false);
    expect(res.code).toBe("PARENT_PROJECT_NOT_FOUND");
  });

  it("allows linking a standalone project under a root project", () => {
    const res = validateSubprojectAssignment(nodes, "root-2", "root-1");
    expect(res.ok).toBe(true);
    expect(res.code).toBe("OK");
  });

  it("allows unlinking a sub-project back to standalone root (parent = null)", () => {
    const res = validateSubprojectAssignment(nodes, "sub-1", null);
    expect(res.ok).toBe(true);
    expect(res.code).toBe("OK");
  });
});

describe("Phase 1 — Parent Roll-up EVM & CPI/SPI From Sums (Never Averaged)", () => {
  it("computes parent roll-up = own + sub-projects and derives CPI/SPI from summed EV, PV, AC", () => {
    // Parent own: EV=100, PV=100, AC=100 (CPI=1.00, SPI=1.00)
    // Sub A:      EV=900, PV=1000, AC=1000 (CPI=0.90, SPI=0.90)
    // Sub B:      EV=200, PV=100, AC=100 (CPI=2.00, SPI=2.00)
    // Naive average of CPIs = (1.0 + 0.9 + 2.0) / 3 = 1.3000 (WRONG!)
    // True CPI from sums = (100+900+200) / (100+1000+100) = 1200 / 1200 = 1.0000 (CORRECT!)
    // True SPI from sums = 1200 / (100+1000+100) = 1200 / 1200 = 1.0000 (CORRECT!)
    const parent = makeProject({
      id: "p-root",
      project_code: "P-01",
      name: "مشروع رئيسي",
      total_contract_value: 200_000,
      total_budget_bac: 150_000,
      total_pv: 100,
      total_ev: 100,
      total_ac: 100,
    });
    const subA = makeProject({
      id: "p-sub-a",
      project_code: "P-01-A",
      name: "فرعي أ",
      parent_project_id: "p-root",
      total_contract_value: 1_000_000,
      total_budget_bac: 900_000,
      total_pv: 1000,
      total_ev: 900,
      total_ac: 1000,
    });
    const subB = makeProject({
      id: "p-sub-b",
      project_code: "P-01-B",
      name: "فرعي ب",
      parent_project_id: "p-root",
      total_contract_value: 300_000,
      total_budget_bac: 250_000,
      total_pv: 100,
      total_ev: 200,
      total_ac: 100,
    });

    const rollup = computeProjectRollup(parent, [subA, subB]);

    expect(rollup.subprojects_count).toBe(2);
    expect(rollup.is_subproject).toBe(false);
    expect(rollup.total_contract_value).toBe(1_500_000);
    expect(rollup.total_budget_bac).toBe(1_300_000);
    expect(rollup.total_pv).toBe(1200);
    expect(rollup.total_ev).toBe(1200);
    expect(rollup.total_ac).toBe(1200);
    expect(rollup.cpi).toBe(1);
    expect(rollup.spi).toBe(1);
    expect(rollup.cost_variance_cv).toBe(0);
    expect(rollup.schedule_variance_sv).toBe(0);
    expect(rollup.own_contract_value).toBe(200_000);
    expect(rollup.children_contract_value).toBe(1_300_000);
  });

  it("handles weighted CPI/SPI accurately when ratios differ strongly", () => {
    const evm = computeEvmFromSums({
      total_contract_value: 500_000,
      total_budget_bac: 400_000,
      total_pv: 250_000,
      total_ev: 200_000,
      total_ac: 250_000,
    });

    expect(evm.cpi).toBe(0.8);
    expect(evm.spi).toBe(0.8);
    expect(evm.cost_variance_cv).toBe(-50_000);
    expect(evm.schedule_variance_sv).toBe(-50_000);
    expect(evm.eac).toBe(500_000);
  });
});

describe("Phase 1 — Portfolio Totals Without Double Counting", () => {
  it("sums ONLY root roll-ups so sub-projects are never counted twice", () => {
    const parentRaw = makeProject({
      id: "root-1",
      project_code: "P-1",
      name: "مشروع رئيسي",
      total_contract_value: 500_000,
      total_budget_bac: 400_000,
      total_pv: 200_000,
      total_ev: 180_000,
      total_ac: 200_000,
    });
    const sub1Raw = makeProject({
      id: "sub-1",
      project_code: "P-1-A",
      name: "فرعي 1",
      parent_project_id: "root-1",
      total_contract_value: 300_000,
      total_budget_bac: 250_000,
      total_pv: 100_000,
      total_ev: 120_000,
      total_ac: 100_000,
    });
    const standaloneRaw = makeProject({
      id: "root-2",
      project_code: "P-2",
      name: "مشروع مستقل",
      total_contract_value: 200_000,
      total_budget_bac: 150_000,
      total_pv: 100_000,
      total_ev: 100_000,
      total_ac: 100_000,
    });

    const root1Rollup = computeProjectRollup(parentRaw, [sub1Raw]);
    const sub1Rollup = computeProjectRollup(sub1Raw, []);
    const root2Rollup = computeProjectRollup(standaloneRaw, []);

    const allProjects = [root1Rollup, sub1Rollup, root2Rollup];
    const totals = computePortfolioTotalsWithoutDoubleCounting(allProjects);

    // True portfolio = 500k + 300k + 200k = 1,000,000 (NOT 1,300,000!)
    expect(totals.totalContractValue).toBe(1_000_000);
    expect(totals.totalBudgetBac).toBe(800_000);
    expect(totals.totalPv).toBe(400_000);
    expect(totals.totalEv).toBe(400_000);
    expect(totals.totalAc).toBe(400_000);
    expect(totals.cpi).toBe(1);
    expect(totals.spi).toBe(1);

    const groups = buildProjectHierarchyGroups(allProjects);
    expect(groups).toHaveLength(2);
    expect(groups[0].root.id).toBe("root-1");
    expect(groups[0].subprojects).toHaveLength(1);
    expect(groups[0].subprojects[0].id).toBe("sub-1");
    expect(groups[1].root.id).toBe("root-2");
    expect(groups[1].subprojects).toHaveLength(0);
  });
});

describe("Phase 1 — RPC Error Mapping & Static Favicon / Migration Contracts", () => {
  it("maps sub-project RPC error codes to clean Arabic messages", () => {
    expect(
      mapRpcErrorToArabic({
        message:
          "SUBPROJECT_DEPTH_EXCEEDED: لا يمكن إضافة مشروع فرعي تحت مشروع فرعي (الحد الأقصى مستوى واحد فقط)",
      })
    ).toContain("مستوى واحد فقط");

    expect(
      mapRpcErrorToArabic({
        message:
          "PARENT_HAS_SUBPROJECTS: لا يمكن تحويل مشروع رئيسي لديه مشاريع فرعية إلى مشروع فرعي",
      })
    ).toContain("مشاريع فرعية");
  });

  it("verifies COC square PNG favicon files exist and migration enforces security_invoker", () => {
    const appIcon = resolve(process.cwd(), "app/icon.png");
    const publicFavicon = resolve(process.cwd(), "public/brand/favicon-coc.png");
    expect(existsSync(appIcon)).toBe(true);
    expect(existsSync(publicFavicon)).toBe(true);

    const migrationSql = readFileSync(
      resolve(
        process.cwd(),
        "supabase/migrations/20261228000007_subprojects_rollup.sql"
      ),
      "utf8"
    );
    expect(migrationSql).toContain("security_invoker = true");
    expect(migrationSql).toContain("trg_projects_enforce_single_level");
    expect(migrationSql).toContain("app_private.require_actor_role");
  });
});
