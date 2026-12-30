import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { runCpmSchedule } from "@/lib/cpm-engine";
import { buildGeneratedScheduleWorkbook } from "@/lib/schedule-excel-export";
import { generateScheduleFromBoq } from "@/lib/schedule-generator";
import {
  exportGeneratedScheduleToXer,
  exportImportedP6ToXer,
  sanitizeXerProjectName,
} from "@/lib/xer-exporter";
import { parseXerBuffer, parseXerText } from "@/lib/xer-parser";

function buildSampleGenerated() {
  return generateScheduleFromBoq({
    projectId: "11111111-1111-1111-1111-111111111111",
    projectName: "برج الرياض | Phase <1>",
    boqVersion: 2,
    projectStartDate: "2026-01-03", // Saturday
    dataDate: "2026-01-03",
    dayHrCnt: 8,
    boqLines: [
      {
        boqItemId: "id-1",
        boqLineUid: "UID-1",
        boqVersion: 2,
        itemCode: "C-01",
        title: "أعمال الحفر والردم",
        unit: "m3",
        plannedQty: 40,
        discipline: "civil",
        category: "Substructure",
        productivityRateId: null,
        lineOrder: 1,
      },
      {
        boqItemId: "id-2",
        boqLineUid: "UID-2",
        boqVersion: 2,
        itemCode: "M-01",
        title: "تمديدات كهربائية",
        unit: "m",
        plannedQty: 60,
        discipline: "electrical",
        category: "Power",
        productivityRateId: null,
        lineOrder: 2,
      },
      {
        boqItemId: "id-3",
        boqLineUid: "UID-3",
        boqVersion: 2,
        itemCode: "F-01",
        title: "=SUM(A1:A5) Finishes",
        unit: "m2",
        plannedQty: 20,
        discipline: "finishing",
        category: "Paint",
        productivityRateId: null,
        lineOrder: 3,
      },
    ],
    productivityRates: [],
    overridesByBoqUid: {
      "UID-1": { tradeOverride: "earthworks", manualDurationDays: 3 },
      "UID-2": { inlineDailyRatePerCrew: 20, crews: 1 }, // 3 days
      "UID-3": { manualDurationDays: 2 },
    },
    tradeLinkOverrides: [
      { fromTrade: "earthworks", toTrade: "mep", type: "PR_FS", lagDays: 1 },
      { fromTrade: "mep", toTrade: "finishes", type: "PR_SS", lagDays: 1 },
    ],
  });
}

describe("lib/xer-exporter (Phase 10B-2)", () => {
  it("writes valid ERMHDR, CRLF, single %E, sanitizes | < >, and contains ZERO cost tables", () => {
    const gen = buildSampleGenerated();
    expect(gen.isExportAllowed).toBe(true);

    const exported = exportGeneratedScheduleToXer({
      projectShortName: "RUH|01<A>",
      projectName: "برج الرياض | Phase <1>",
      dataDate: gen.dataDate,
      projectStartDate: gen.projectStartDate,
      exportDate: "2026-01-03",
      dayHrCnt: 8,
      holidayExceptions: ["2026-01-06"],
      activities: gen.activities,
      links: gen.links,
      encoding: "utf-8",
      locale: "ar",
    });

    expect(exported.text.startsWith("ERMHDR\t")).toBe(true);
    expect(exported.text).toContain("\r\n");
    expect(exported.text.trimEnd().endsWith("\r\n%E")).toBe(true);
    expect(exported.text.match(/^%E$/gm)).toHaveLength(1);
    expect(sanitizeXerProjectName("RUH|01<A>")).toBe("RUH-01-A-");

    // Zero cost tables / fields
    expect(exported.text).not.toContain("%T\tPROJCOST");
    expect(exported.text.toLowerCase()).not.toContain("target_cost");
    expect(exported.text.toLowerCase()).not.toContain("act_cost");

    // Byte-identical determinism
    const exported2 = exportGeneratedScheduleToXer({
      projectShortName: "RUH|01<A>",
      projectName: "برج الرياض | Phase <1>",
      dataDate: gen.dataDate,
      projectStartDate: gen.projectStartDate,
      exportDate: "2026-01-03",
      dayHrCnt: 8,
      holidayExceptions: ["2026-01-06"],
      activities: gen.activities,
      links: gen.links,
      encoding: "utf-8",
      locale: "ar",
    });
    expect(exported2.text).toBe(exported.text);

    // Save deterministic sample export for manual Primavera P6 import verification
    writeFileSync(
      resolve(process.cwd(), "tests/fixtures/generated-sample-export.xer"),
      exported.bytes
    );
  });

  it("achieves exact CPM round-trip parity (ES, EF, LS, LF, TF, FF) with holidays and lags", () => {
    const gen = buildSampleGenerated();
    const exported = exportGeneratedScheduleToXer({
      projectShortName: "RUH-01",
      projectName: "برج الرياض",
      dataDate: gen.dataDate,
      projectStartDate: gen.projectStartDate,
      exportDate: "2026-01-03",
      dayHrCnt: 8,
      holidayExceptions: ["2026-01-06"],
      activities: gen.activities,
      links: gen.links,
      encoding: "utf-8",
      locale: "ar",
    });

    const parsed = parseXerBuffer(exported.bytes, { encoding: "utf-8", locale: "en" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const cpmRoundTrip = runCpmSchedule({
      dataDate: parsed.selectedProject.dataDate!,
      projectStart: parsed.selectedProject.planStartDate,
      calendars: parsed.calendars.map((c) => ({
        id: c.p6ClndrId,
        name: c.clndrName,
        dayHrCnt: c.dayHrCnt,
        clndrData: c.clndrData,
      })),
      activities: parsed.activities.map((a) => ({
        id: a.p6TaskId,
        taskCode: a.taskCode,
        taskName: a.taskName,
        taskType: a.taskType,
        statusCode: a.statusCode,
        wbsId: a.wbsId,
        calendarId: a.clndrId,
        dayHrCnt: a.dayHrCnt,
        targetDurationHours: a.targetDrtnHrCnt,
        remainingDurationHours: a.remainDrtnHrCnt,
        actualStart: a.actStartDate,
        actualFinish: a.actEndDate,
        constraintType: a.cstrType,
        constraintDate: a.cstrDate,
        constraintType2: a.cstrType2,
        constraintDate2: a.cstrDate2,
      })),
      relationships: parsed.predecessors.map((p) => ({
        predecessorId: p.predTaskId,
        successorId: p.taskId,
        type: p.predType,
        lagHours: p.lagHrCnt,
      })),
      includeSaudiRegulatoryWarnings: false,
    });

    // Re-run baseline with the SAME holiday exception calendar to compare apples-to-apples
    const cpmExpected = runCpmSchedule({
      dataDate: gen.dataDate,
      projectStart: gen.projectStartDate,
      calendars: parsed.calendars.map((c) => ({
        id: c.p6ClndrId,
        name: c.clndrName,
        dayHrCnt: c.dayHrCnt,
        clndrData: c.clndrData,
      })),
      activities: gen.activities.map((a) => ({
        id: a.activityCode,
        taskCode: a.activityCode,
        taskName: a.taskName,
        taskType: a.taskType,
        statusCode: "TK_NotStart",
        calendarId: parsed.calendars[0].p6ClndrId,
        dayHrCnt: 8,
        targetDurationHours: (a.durationDays ?? 0) * 8,
        remainingDurationHours: (a.durationDays ?? 0) * 8,
      })),
      relationships: gen.links.map((l) => ({
        predecessorId: l.predecessorCode,
        successorId: l.successorCode,
        type: l.predType,
        lagHours: l.lagDays * 8,
      })),
      includeSaudiRegulatoryWarnings: false,
    });

    for (const a of cpmRoundTrip.activities) {
      const exp = cpmExpected.activityById[a.taskCode];
      expect(a.earlyStart).toBe(exp.earlyStart);
      expect(a.earlyFinish).toBe(exp.earlyFinish);
      expect(a.lateStart).toBe(exp.lateStart);
      expect(a.lateFinish).toBe(exp.lateFinish);
      expect(a.totalFloatDays).toBe(exp.totalFloatDays);
      expect(a.freeFloatDays).toBe(exp.freeFloatDays);
    }
  });

  it("preserves Arabic names in BOTH windows-1256 (default for Arabic) and utf-8, and warns on unrepresentable chars", () => {
    const gen = buildSampleGenerated();

    const win1256 = exportGeneratedScheduleToXer({
      projectShortName: "RUH-AR",
      projectName: "برج الرياض",
      dataDate: gen.dataDate,
      projectStartDate: gen.projectStartDate,
      exportDate: "2026-01-03",
      dayHrCnt: 8,
      activities: gen.activities,
      links: gen.links,
      // omit encoding -> auto-selects windows-1256 because Arabic is present!
      locale: "ar",
    });
    expect(win1256.encodingUsed).toBe("windows-1256");

    const parsed1256 = parseXerBuffer(win1256.bytes, { encoding: "auto" });
    expect(parsed1256.ok).toBe(true);
    if (!parsed1256.ok) return;
    expect(parsed1256.encodingUsed).toBe("windows-1256");
    expect(parsed1256.activities.some((a) => a.taskName === "أعمال الحفر والردم")).toBe(true);

    const utf8 = exportGeneratedScheduleToXer({
      projectShortName: "RUH-AR",
      projectName: "برج الرياض",
      dataDate: gen.dataDate,
      projectStartDate: gen.projectStartDate,
      exportDate: "2026-01-03",
      dayHrCnt: 8,
      activities: gen.activities,
      links: gen.links,
      encoding: "utf-8",
      locale: "ar",
    });
    const parsedUtf8 = parseXerBuffer(utf8.bytes, { encoding: "utf-8" });
    expect(parsedUtf8.ok).toBe(true);
    if (!parsedUtf8.ok) return;
    expect(parsedUtf8.activities.some((a) => a.taskName === "تمديدات كهربائية")).toBe(true);

    // Unrepresentable character (emoji) in windows-1256 emits warning
    const badChars = exportGeneratedScheduleToXer({
      projectShortName: "RUH",
      projectName: "Project 🏗️",
      dataDate: gen.dataDate,
      projectStartDate: gen.projectStartDate,
      exportDate: "2026-01-03",
      dayHrCnt: 8,
      activities: gen.activities,
      links: gen.links,
      encoding: "windows-1256",
    });
    expect(badChars.warnings.some((w) => w.code === "XER_UNREPRESENTABLE_CHARS")).toBe(true);
  });

  it("passes golden round-trip on tests/fixtures/sample-p6-update.xer", () => {
    const fixtureText = readFileSync(
      resolve(process.cwd(), "tests/fixtures/sample-p6-update.xer"),
      "utf-8"
    );
    const orig = parseXerText(fixtureText, { locale: "en" });
    expect(orig.ok).toBe(true);
    if (!orig.ok) return;

    const reExported = exportImportedP6ToXer({
      parsed: orig,
      exportDate: "2026-01-10",
      encoding: "utf-8",
    });
    expect(reExported.unpreservedItems.length).toBeGreaterThan(0);

    const reParsed = parseXerBuffer(reExported.bytes, { encoding: "utf-8" });
    expect(reParsed.ok).toBe(true);
    if (!reParsed.ok) return;

    expect(reParsed.activities).toHaveLength(orig.activities.length);
    expect(reParsed.wbsNodes).toHaveLength(orig.wbsNodes.length);
    expect(reParsed.predecessors).toHaveLength(orig.predecessors.length);

    for (let i = 0; i < orig.activities.length; i += 1) {
      const a = orig.activities[i];
      const b = reParsed.activities.find((x) => x.taskCode === a.taskCode)!;
      expect(b.earlyStartDate).toBe(a.earlyStartDate);
      expect(b.earlyEndDate).toBe(a.earlyEndDate);
      expect(b.lateStartDate).toBe(a.lateStartDate);
      expect(b.lateEndDate).toBe(a.lateEndDate);
      expect(b.actStartDate).toBe(a.actStartDate);
      expect(b.actEndDate).toBe(a.actEndDate);
    }
  });
});

describe("lib/schedule-excel-export (4-sheet Excel workbook)", () => {
  it("builds 4 sheets with RTL view in Arabic, frozen headers, autofilter, formula protection, and ZERO cost columns", () => {
    const gen = buildSampleGenerated();
    const wb = buildGeneratedScheduleWorkbook({
      result: gen,
      projectName: "برج الرياض",
      projectCode: "RUH-01",
      locale: "ar",
    });

    expect(wb.SheetNames).toHaveLength(4);
    expect(wb.Workbook?.Views?.[0]?.RTL).toBe(true);

    // Check Activity List sheet
    const wsActs = wb.Sheets[wb.SheetNames[1]];
    expect(wsActs["!autofilter"]).toBeDefined();
    expect(wsActs["!views"]?.[0]?.state).toBe("frozen");
    expect(wsActs["!views"]?.[0]?.rightToLeft).toBe(true);

    // Ensure formula-like activity name (`=SUM(A1:A5) Finishes`) is neutralized
    const allCellsJson = JSON.stringify(
      Object.values(wb.Sheets).map((s) => XLSX.utils.sheet_to_json(s, { header: 1 }))
    );
    expect(allCellsJson).toContain("'=SUM(A1:A5) Finishes");

    // Zero cost / SAR headers in any sheet
    const lowerAll = allCellsJson.toLowerCase();
    for (const forbidden of ["تكلفة", "ميزانية", "سعر", "budget", "cost", "price", "sar"]) {
      expect(lowerAll).not.toContain(forbidden);
    }
  });
});
