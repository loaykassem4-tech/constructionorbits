import { describe, expect, it } from "vitest";
import {
  canRoleUploadEntityAttachments,
  getAttachmentLockMode,
  getCategoriesForEntity,
} from "@/lib/attachment-types";
import {
  getMaxBytesForEntity,
  isAllowedCategoryForEntity,
} from "@/lib/attachments";
import {
  doesDecisionSupersedePrior,
  getSubmittalDisciplineLabel,
  isSubmittalRevisionApproved,
  isSubmittalRevisionOverdue,
} from "@/lib/submittals";
import { hasPermission } from "@/lib/permissions";

describe("Phase 11B-DB — Submittals, Direct-to-Storage 25 MB Limit & Rules", () => {
  it("enforces 25 MB limit for submittal_revision and preserves 4 MB for standard entities", () => {
    expect(getMaxBytesForEntity("submittal_revision")).toBe(25 * 1024 * 1024);
    expect(getMaxBytesForEntity("site_daily_log")).toBe(4 * 1024 * 1024);
    expect(getMaxBytesForEntity("ipc")).toBe(4 * 1024 * 1024);
    expect(getMaxBytesForEntity("inspection_request")).toBe(4 * 1024 * 1024);
  });

  it("enforces submittal_revision attachment roles, lock modes, and signed consultant form rules", () => {
    expect(canRoleUploadEntityAttachments("admin", "submittal_revision")).toBe(true);
    expect(canRoleUploadEntityAttachments("pm", "submittal_revision")).toBe(true);
    expect(canRoleUploadEntityAttachments("tech_office", "submittal_revision")).toBe(true);
    expect(canRoleUploadEntityAttachments("site_engineer", "submittal_revision")).toBe(false);
    expect(canRoleUploadEntityAttachments("finance", "submittal_revision")).toBe(false);
    expect(canRoleUploadEntityAttachments("procurement", "submittal_revision")).toBe(false);

    expect(isAllowedCategoryForEntity("submittal_revision", "signed_consultant_form")).toBe(true);
    expect(isAllowedCategoryForEntity("submittal_revision", "drawing")).toBe(true);
    expect(getCategoriesForEntity("submittal_revision", "tech_office")).toContain(
      "signed_consultant_form"
    );
    expect(getCategoriesForEntity("submittal_revision", "site_engineer")).not.toContain(
      "signed_consultant_form"
    );

    expect(getAttachmentLockMode("submittal_revision", "draft")).toBe("writable");
    expect(getAttachmentLockMode("submittal_revision", "submitted")).toBe("add_only");
    expect(getAttachmentLockMode("submittal_revision", "approved")).toBe("locked");
    expect(getAttachmentLockMode("submittal_revision", "approved_as_noted")).toBe("locked");
    expect(getAttachmentLockMode("submittal_revision", "revise_and_resubmit")).toBe("locked");
    expect(getAttachmentLockMode("submittal_revision", "rejected")).toBe("locked");
    expect(getAttachmentLockMode("submittal_revision", "superseded")).toBe("locked");
  });

  it("evaluates overdue status and supersede semantics accurately", () => {
    expect(
      isSubmittalRevisionOverdue(
        { status: "submitted", required_response_date: "2026-12-20" },
        "2026-12-30"
      )
    ).toBe(true);
    expect(
      isSubmittalRevisionOverdue(
        { status: "submitted", required_response_date: "2026-12-30" },
        "2026-12-30"
      )
    ).toBe(false);
    expect(
      isSubmittalRevisionOverdue(
        { status: "approved", required_response_date: "2026-12-20" },
        "2026-12-30"
      )
    ).toBe(false);

    expect(doesDecisionSupersedePrior("approved")).toBe(true);
    expect(doesDecisionSupersedePrior("approved_as_noted")).toBe(true);
    expect(doesDecisionSupersedePrior("revise_and_resubmit")).toBe(false);
    expect(doesDecisionSupersedePrior("rejected")).toBe(false);

    expect(isSubmittalRevisionApproved("approved")).toBe(true);
    expect(isSubmittalRevisionApproved("approved_as_noted")).toBe(true);
    expect(isSubmittalRevisionApproved("superseded")).toBe(false);
    expect(isSubmittalRevisionApproved("submitted")).toBe(false);
  });

  it("exposes localized discipline labels and enforces submittals:* RBAC", () => {
    expect(getSubmittalDisciplineLabel("electrical", "ar")).toBe("كهربائي");
    expect(getSubmittalDisciplineLabel("electrical", "en")).toBe("Electrical");

    expect(hasPermission("admin", "submittals:write")).toBe(true);
    expect(hasPermission("pm", "submittals:decide")).toBe(true);
    expect(hasPermission("tech_office", "submittals:decide")).toBe(true);
    expect(hasPermission("site_engineer", "submittals:read")).toBe(true);
    expect(hasPermission("site_engineer", "submittals:write")).toBe(false);
    expect(hasPermission("site_engineer", "submittals:decide")).toBe(false);
    expect(hasPermission("finance", "submittals:read")).toBe(true);
    expect(hasPermission("finance", "submittals:write")).toBe(false);
    expect(hasPermission("procurement", "submittals:read")).toBe(true);
    expect(hasPermission("procurement", "submittals:decide")).toBe(false);
  });
});
