import { describe, expect, it, vi } from "vitest";
import {
  computeDraftDiff,
  computeDurationDays,
  generateScheduleFromBoq,
  PROJECT_FINISH_MILESTONE_CODE,
  PROJECT_START_MILESTONE_CODE,
  reapplyOverridesByUid,
  validateCandidateLink,
  type GeneratorBoqLineInput,
  type GeneratorProductivityRateInput,
  type ScheduleGeneratorInput,
} from "@/lib/schedule-generator";
import {
  SCHED_GEN_BOQ_COLUMNS,
  SCHED_GEN_DRAFT_ACTIVITY_COLUMNS,
  SCHED_GEN_DRAFT_LINK_COLUMNS,
} from "@/lib/schedule-generator-data";
import { mapBoqDisciplineToTrade } from "@/lib/trade-sequence";

// Mock next/cache & lib/auth so we can test server action RBAC directly
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  requireActionPermission: vi.fn(),
}));

import { requireActionPermission } from "@/lib/auth";
import { saveGeneratedScheduleDraftAction } from "@/app/(dashboard)/projects/[id]/activities/schedule-generator-actions";

const SAMPLE_RATES: GeneratorProductivityRateInput[] = [
  { id: "R-CONC", label: "Concrete Pour", unit: "m3", discipline: "civil", dailyRatePerWorker: 10 },
  { id: "R-MEP", label: "Ducting", unit: "m2", discipline: "mechanical", dailyRatePerWorker: 25 },
  { id: "R-ZERO", label: "Bad Zero Rate", unit: "m3", discipline: "civil", dailyRatePerWorker: 0 },
  { id: "R-NEG", label: "Bad Neg Rate", unit: "m3", discipline: "civil", dailyRatePerWorker: -5 },
];

function makeLine(
  uid: string,
  overrides: Partial<GeneratorBoqLineInput> = {}
): GeneratorBoqLineInput {
  return {
    boqItemId: `id-${uid}`,
    boqLineUid: uid,
    boqVersion: 1,
    itemCode: uid,
    title: `Item ${uid}`,
    unit: "m3",
    plannedQty: 30,
    discipline: "civil",
    specialty: null,
    category: "Core",
    measurementType: "quantity",
    productivityRateId: "R-CONC",
    lineOrder: 1,
    ...overrides,
  };
}

function baseInput(
  overrides: Partial<ScheduleGeneratorInput> = {}
): ScheduleGeneratorInput {
  return {
    projectId: "11111111-1111-1111-1111-111111111111",
    projectName: "Test Tower",
    boqVersion: 1,
    projectStartDate: "2026-01-03", // Saturday (working day in Saudi)
    dataDate: "2026-01-03",
    boqLines: [makeLine("L1", { plannedQty: 30 })],
    productivityRates: SAMPLE_RATES,
    dayHrCnt: 8,
    ...overrides,
  };
}

describe("lib/schedule-generator", () => {
  it("computes duration with exact multiples, decimals (ceil), and crew scaling", () => {
    expect(computeDurationDays(30, 10, 1)).toBe(3); // exact multiple
    expect(computeDurationDays(30.0000000001, 10, 1)).toBe(3); // float guard (-1e-9)
    expect(computeDurationDays(31, 10, 1)).toBe(4); // rounds up
    expect(computeDurationDays(1, 100, 1)).toBe(1); // minimum 1 day
    expect(computeDurationDays(40, 10, 2)).toBe(2); // 2 crews
    expect(computeDurationDays(0, 10, 1)).toBeNull();
    expect(computeDurationDays(10, 0, 1)).toBeNull();
    expect(computeDurationDays(10, -5, 1)).toBeNull();
  });

  it("flags missing, zero, negative, lump-sum, and unit-mismatched rates and locks save/export", () => {
    const res = generateScheduleFromBoq(
      baseInput({
        boqLines: [
          makeLine("OK", { plannedQty: 20, productivityRateId: "R-CONC" }),
          makeLine("MISS", { productivityRateId: null }),
          makeLine("ZERO", { productivityRateId: "R-ZERO" }),
          makeLine("NEG", { productivityRateId: "R-NEG" }),
          makeLine("LUMP", { measurementType: "lump_sum", unit: "ls", productivityRateId: "R-CONC" }),
          makeLine("MISM", { unit: "ton", productivityRateId: "R-CONC" }),
        ],
      })
    );

    const byUid = (uid: string) => res.activities.find((a) => a.boqLineUid === uid)!;
    expect(byUid("OK").needsDuration).toBe(false);
    expect(byUid("OK").durationDays).toBe(2);
    expect(byUid("OK").rateSource).toBe("master_rate");
    expect(byUid("OK").assumptions[0]).toContain("1-worker crew");

    expect(byUid("MISS").needsDuration).toBe(true);
    expect(byUid("ZERO").needsDuration).toBe(true);
    expect(byUid("NEG").needsDuration).toBe(true);
    expect(byUid("LUMP").needsDuration).toBe(true);
    expect(byUid("LUMP").warnings.some((w) => w.code === "NEEDS_DURATION_LUMP_SUM")).toBe(true);
    expect(byUid("MISM").needsDuration).toBe(true);
    expect(byUid("MISM").warnings.some((w) => w.code === "UNIT_MISMATCH")).toBe(true);

    // Save & export MUST be locked, and finish date / float / critical count MUST be null
    expect(res.hasMissingDuration).toBe(true);
    expect(res.isSaveAllowed).toBe(false);
    expect(res.isExportAllowed).toBe(false);
    expect(res.summary.missingDurationCount).toBe(5);
    expect(res.summary.projectFinishDate).toBeNull();
    expect(res.summary.criticalCount).toBeNull();
    expect(res.cpmResult).toBeNull();
  });

  it("excludes planned_qty <= 0 lines and reports them in warnings", () => {
    const res = generateScheduleFromBoq(
      baseInput({
        boqLines: [
          makeLine("POS", { plannedQty: 20 }),
          makeLine("ZERO_QTY", { plannedQty: 0 }),
          makeLine("NEG_QTY", { plannedQty: -3 }),
        ],
      })
    );

    expect(res.excludedLines).toHaveLength(2);
    expect(res.activities.filter((a) => a.taskType === "TT_Task")).toHaveLength(1);
    expect(res.warnings.filter((w) => w.code === "BOQ_LINE_EXCLUDED_NON_POSITIVE_QTY")).toHaveLength(2);
    expect(res.isSaveAllowed).toBe(true);
  });

  it("is strictly deterministic (byte-identical output for identical inputs)", () => {
    const input = baseInput({
      boqLines: [
        makeLine("B", { discipline: "mechanical", unit: "m2", productivityRateId: "R-MEP", lineOrder: 2 }),
        makeLine("A", { discipline: "civil", lineOrder: 1 }),
      ],
    });
    const out1 = JSON.stringify(generateScheduleFromBoq(input));
    const out2 = JSON.stringify(generateScheduleFromBoq(input));
    expect(out1).toBe(out2);
  });

  it("keeps existing activity IDs by boq_line_uid and assigns new lines new IDs", () => {
    const res = generateScheduleFromBoq(
      baseInput({
        boqLines: [
          makeLine("UID-1", { lineOrder: 1 }),
          makeLine("UID-NEW", { lineOrder: 2 }),
        ],
        existingCodesByBoqUid: {
          "UID-1": "A1050",
        },
      })
    );

    const byUid = (u: string) => res.activities.find((a) => a.boqLineUid === u)!;
    expect(byUid("UID-1").activityCode).toBe("A1050");
    expect(byUid("UID-NEW").activityCode).toBe("A1060");
  });

  it("enforces trade template order, skips absent trades, flags civil & unclassified, and supports overrides", () => {
    expect(mapBoqDisciplineToTrade("civil")).toEqual({
      trade: "concrete",
      isDefaultedFromCivil: true,
      isUnclassified: false,
    });
    expect(mapBoqDisciplineToTrade("general")).toEqual({
      trade: "unclassified",
      isDefaultedFromCivil: false,
      isUnclassified: true,
    });

    // Concrete -> MEP -> Finishes (earthworks, masonry, plaster absent -> skipped across)
    // Unclassified stays outside template!
    const res = generateScheduleFromBoq(
      baseInput({
        boqLines: [
          makeLine("FIN", { discipline: "finishing", plannedQty: 10, lineOrder: 3 }),
          makeLine("CON", { discipline: "civil", plannedQty: 10, lineOrder: 1 }),
          makeLine("MEP", { discipline: "electrical", plannedQty: 10, lineOrder: 2 }),
          makeLine("UNC", { discipline: "general", plannedQty: 10, lineOrder: 4 }),
        ],
      })
    );

    expect(res.presentTrades).toEqual(["concrete", "mep", "finishes"]);
    expect(res.activeTradeLinks.map((l) => `${l.fromTrade}->${l.toTrade}`)).toEqual([
      "concrete->mep",
      "mep->finishes",
    ]);

    const con = res.activities.find((a) => a.boqLineUid === "CON")!;
    const unc = res.activities.find((a) => a.boqLineUid === "UNC")!;
    expect(con.warnings.some((w) => w.code === "CIVIL_DEFAULTED_TO_CONCRETE")).toBe(true);
    expect(unc.warnings.some((w) => w.code === "UNCLASSIFIED_TRADE")).toBe(true);

    // Every task has at least one predecessor and one successor (no open ends)
    const tasks = res.activities.filter((a) => a.taskType === "TT_Task");
    for (const t of tasks) {
      expect(res.links.some((l) => l.successorCode === t.activityCode)).toBe(true);
      expect(res.links.some((l) => l.predecessorCode === t.activityCode)).toBe(true);
    }
    expect(res.links.some((l) => l.predecessorCode === PROJECT_START_MILESTONE_CODE)).toBe(true);
    expect(res.links.some((l) => l.successorCode === PROJECT_FINISH_MILESTONE_CODE)).toBe(true);

    // Override trade of CON to earthworks and add SS lag on trade link
    const overridden = generateScheduleFromBoq(
      baseInput({
        boqLines: [
          makeLine("CON", { discipline: "civil", plannedQty: 10, lineOrder: 1 }),
          makeLine("MEP", { discipline: "electrical", plannedQty: 10, lineOrder: 2 }),
        ],
        overridesByBoqUid: {
          CON: { tradeOverride: "earthworks" },
        },
        tradeLinkOverrides: [
          { fromTrade: "earthworks", toTrade: "mep", type: "PR_SS", lagDays: 1 },
        ],
      })
    );
    expect(overridden.presentTrades).toEqual(["earthworks", "mep"]);
    expect(overridden.activeTradeLinks[0].type).toBe("PR_SS");
    expect(overridden.activeTradeLinks[0].lagDays).toBe(1);
    expect(overridden.activeTradeLinks[0].isOverridden).toBe(true);
  });

  it("supports inline rate vs manual duration overrides and unlocks CPM/save", () => {
    const res = generateScheduleFromBoq(
      baseInput({
        boqLines: [
          makeLine("A", { plannedQty: 50, productivityRateId: null, lineOrder: 1 }),
          makeLine("B", { plannedQty: 10, productivityRateId: null, lineOrder: 2 }),
        ],
        overridesByBoqUid: {
          A: { inlineDailyRatePerCrew: 10, crews: 2 }, // ceil(50 / 20) = 3 days
          B: { manualDurationDays: 4, manualReason: "Vendor lead time" },
        },
      })
    );

    expect(res.hasMissingDuration).toBe(false);
    expect(res.isSaveAllowed).toBe(true);
    const a = res.activities.find((x) => x.boqLineUid === "A")!;
    const b = res.activities.find((x) => x.boqLineUid === "B")!;
    expect(a.durationDays).toBe(3);
    expect(a.rateSource).toBe("inline_rate");
    expect(b.durationDays).toBe(4);
    expect(b.rateSource).toBe("manual");
    expect(b.manualReason).toBe("Vendor lead time");
    // Data date Sat 2026-01-03: A = Sat 03, Sun 04, Mon 05; B = Tue 06, Wed 07, Thu 08, Fri off, Sat 10
    expect(a.earlyStart).toBe("2026-01-03");
    expect(a.earlyFinish).toBe("2026-01-05");
    expect(b.earlyStart).toBe("2026-01-06");
    expect(b.earlyFinish).toBe("2026-01-10");
  });

  it("rejects self-links, duplicates, and cycles", () => {
    const base = generateScheduleFromBoq(
      baseInput({
        boqLines: [
          makeLine("A", { plannedQty: 20, lineOrder: 1 }),
          makeLine("B", { plannedQty: 20, lineOrder: 2 }),
        ],
      })
    );
    const codes = base.activities.map((a) => a.activityCode);

    expect(
      validateCandidateLink({
        activityCodes: codes,
        existingLinks: base.links,
        candidate: { predecessorCode: "A1010", successorCode: "A1010", predType: "PR_FS", lagDays: 0 },
      })
    ).toMatchObject({ ok: false, code: "SELF_LINK" });

    expect(
      validateCandidateLink({
        activityCodes: codes,
        existingLinks: base.links,
        candidate: { predecessorCode: "A1010", successorCode: "A1020", predType: "PR_FS", lagDays: 0 },
      })
    ).toMatchObject({ ok: false, code: "DUPLICATE_LINK" });

    expect(
      validateCandidateLink({
        activityCodes: codes,
        existingLinks: base.links,
        candidate: { predecessorCode: "A1020", successorCode: "A1010", predType: "PR_FS", lagDays: 0 },
      })
    ).toMatchObject({ ok: false, code: "CYCLE_DETECTED" });
  });

  it("computes draft diff and re-applies localStorage overrides by boq_line_uid across BOQ versions", () => {
    const diff = computeDraftDiff(
      [
        { activityCode: "A1010", boqLineUid: "U1", taskName: "Old", durationDays: 2, wbsTrade: "concrete", crews: 1, productivityRate: 10 },
        { activityCode: "A1020", boqLineUid: "U2", taskName: "Removed", durationDays: 3, wbsTrade: "concrete", crews: 1, productivityRate: 10 },
      ],
      [
        { activityCode: "A1010", boqLineUid: "U1", taskName: "Old", durationDays: 4, wbsTrade: "concrete", crews: 1, productivityRate: 10 },
        { activityCode: "A1030", boqLineUid: "U3", taskName: "Added", durationDays: 5, wbsTrade: "mep", crews: 1, productivityRate: 20 },
      ]
    );
    expect(diff.added.map((x) => x.boqLineUid)).toEqual(["U3"]);
    expect(diff.removed.map((x) => x.boqLineUid)).toEqual(["U2"]);
    expect(diff.changed.map((x) => x.boqLineUid)).toEqual(["U1"]);

    const reapplied = reapplyOverridesByUid(
      { U1: { manualDurationDays: 5 }, U_GONE: { manualDurationDays: 2 } },
      ["U1", "U3"]
    );
    expect(Object.keys(reapplied.matched)).toEqual(["U1"]);
    expect(reapplied.unmatchedUids).toEqual(["U_GONE"]);
  });

  it("never selects cost columns and rejects site_engineer on save", async () => {
    const allCols = `${SCHED_GEN_BOQ_COLUMNS} ${SCHED_GEN_DRAFT_ACTIVITY_COLUMNS} ${SCHED_GEN_DRAFT_LINK_COLUMNS}`.toLowerCase();
    for (const forbidden of ["cost", "price", "budget", "sar", "amount", "salary", "ipc"]) {
      expect(allCols).not.toContain(forbidden);
    }

    vi.mocked(requireActionPermission).mockResolvedValueOnce({
      ok: false,
      status: 403,
      error: "Forbidden",
    });

    const saveRes = await saveGeneratedScheduleDraftAction({
      projectId: "11111111-1111-1111-1111-111111111111",
      boqVersion: 1,
      dataDate: "2026-01-03",
      projectStartDate: "2026-01-03",
      calendarConfig: {},
      tradeSequence: [],
      tradeLinks: [],
      warnings: [],
      activities: [
        {
          activityCode: "A1010",
          boqLineUid: "U1",
          boqItemId: null,
          boqVersion: 1,
          wbsTrade: "concrete",
          wbsCategory: "Core",
          taskType: "TT_Task",
          taskName: "Pour",
          plannedQty: 10,
          unit: "m3",
          productivityRate: 10,
          rateSource: "inline_rate",
          crews: 1,
          durationDays: 1,
          manualReason: null,
          assumptions: [],
          warnings: [],
          sortOrder: 10,
        },
      ],
      links: [],
    });

    expect(saveRes.ok).toBe(false);
  });
});
