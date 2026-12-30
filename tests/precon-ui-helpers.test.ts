import { describe, expect, it } from "vitest";
import { hasPermission, shouldRedirectSiteEngineerToDailyLogs } from "@/lib/permissions";
import {
  getPreconPrintWatermark,
  getPreconValidityState,
} from "@/lib/precon-types";

describe("Phase 11C-UI — Pre-Construction Studio RBAC, Validity & Print Watermark", () => {
  it("restricts precon:* strictly to admin, pm, and tech_office", () => {
    expect(hasPermission("admin", "precon:read")).toBe(true);
    expect(hasPermission("admin", "precon:write")).toBe(true);
    expect(hasPermission("admin", "precon:approve")).toBe(true);

    expect(hasPermission("pm", "precon:read")).toBe(true);
    expect(hasPermission("pm", "precon:write")).toBe(true);
    expect(hasPermission("pm", "precon:approve")).toBe(true);

    expect(hasPermission("tech_office", "precon:read")).toBe(true);
    expect(hasPermission("tech_office", "precon:write")).toBe(true);
    expect(hasPermission("tech_office", "precon:approve")).toBe(false);

    for (const denied of ["finance", "procurement", "site_engineer"] as const) {
      expect(hasPermission(denied, "precon:read")).toBe(false);
      expect(hasPermission(denied, "precon:write")).toBe(false);
      expect(hasPermission(denied, "precon:approve")).toBe(false);
    }

    expect(shouldRedirectSiteEngineerToDailyLogs("site_engineer", "precon:read")).toBe(true);
  });

  it("computes offer validity states (expired, expiring_soon <= 7d, valid)", () => {
    const today = "2026-12-30";
    expect(getPreconValidityState(null, "approved", null, today)).toBe("none");
    expect(getPreconValidityState("2026-12-29", "approved", null, today)).toBe("expired");
    expect(getPreconValidityState("2027-01-06", "approved", null, today)).toBe("expiring_soon");
    expect(getPreconValidityState("2027-01-07", "approved", null, today)).toBe("valid");
    // Once outcome is recorded or converted, no expiry warning
    expect(getPreconValidityState("2026-12-01", "approved", "won", today)).toBe("valid");
    expect(getPreconValidityState("2026-12-01", "converted", "won", today)).toBe("valid");
  });

  it("shows DRAFT watermark on unapproved Pre-Construction studies only", () => {
    expect(getPreconPrintWatermark("intake", "en")).toBe("DRAFT");
    expect(getPreconPrintWatermark("clarification", "ar")).toContain("DRAFT");
    expect(getPreconPrintWatermark("estimation", "en")).toBe("DRAFT");
    expect(getPreconPrintWatermark("review", "en")).toBe("DRAFT");
    expect(getPreconPrintWatermark("cancelled", "en")).toBe("DRAFT");
    expect(getPreconPrintWatermark("approved", "en")).toBeNull();
    expect(getPreconPrintWatermark("converted", "ar")).toBeNull();
  });
});
