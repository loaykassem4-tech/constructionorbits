import { describe, expect, it } from "vitest";
import {
  canRoleUploadEntityAttachments,
  getAttachmentLockMode,
  getCategoriesForEntity,
} from "@/lib/attachment-types";
import {
  canRoleCancelInspectionDraft,
  canRoleCreateDelay,
  canRoleCreateInspection,
  canRoleDecideInspection,
  canRoleManageEot,
  getDelayNoticeUrgency,
  hasOpenInspectionComments,
  isInspectionOverdue,
} from "@/lib/field-qa-types";
import { tFieldQa } from "@/lib/i18n";
import { mapRpcErrorToArabic } from "@/lib/rpc-errors";

describe("Phase 8B — Field QA, Inspections & Delays/EOT helpers", () => {
  it("computes overdue & open-comments inspection badges accurately", () => {
    expect(
      isInspectionOverdue(
        { status: "submitted", required_inspection_date: "2026-12-20" },
        "2026-12-29"
      )
    ).toBe(true);
    expect(
      isInspectionOverdue(
        { status: "submitted", required_inspection_date: "2026-12-29" },
        "2026-12-29"
      )
    ).toBe(false);
    expect(
      isInspectionOverdue(
        { status: "approved", required_inspection_date: "2026-12-20" },
        "2026-12-29"
      )
    ).toBe(false);

    expect(
      hasOpenInspectionComments({
        status: "approved_with_comments",
        comments_closed_at: null,
      })
    ).toBe(true);
    expect(
      hasOpenInspectionComments({
        status: "approved_with_comments",
        comments_closed_at: "2026-12-29T10:00:00Z",
      })
    ).toBe(false);
  });

  it("computes EOT notice urgency badges (≤7 days, overdue, sent, closed)", () => {
    expect(
      getDelayNoticeUrgency(
        {
          notice_due_date: "2026-12-28",
          notice_sent_date: null,
          status: "open",
        },
        "2026-12-29"
      )
    ).toBe("overdue");

    expect(
      getDelayNoticeUrgency(
        {
          notice_due_date: "2027-01-05",
          notice_sent_date: null,
          status: "under_review",
        },
        "2026-12-29"
      )
    ).toBe("due_soon");

    expect(
      getDelayNoticeUrgency(
        {
          notice_due_date: "2027-01-06",
          notice_sent_date: null,
          status: "open",
        },
        "2026-12-29"
      )
    ).toBe("none");

    expect(
      getDelayNoticeUrgency(
        {
          notice_due_date: "2026-12-20",
          notice_sent_date: "2026-12-19",
          status: "open",
        },
        "2026-12-29"
      )
    ).toBe("none");

    expect(
      getDelayNoticeUrgency(
        {
          notice_due_date: "2026-12-20",
          notice_sent_date: null,
          status: "closed",
        },
        "2026-12-29"
      )
    ).toBe("none");
  });

  it("enforces role permissions for inspections and delays", () => {
    expect(canRoleCreateInspection("site_engineer")).toBe(true);
    expect(canRoleCreateInspection("finance")).toBe(false);
    expect(canRoleCreateInspection("procurement")).toBe(false);

    expect(canRoleDecideInspection("site_engineer")).toBe(false);
    expect(canRoleDecideInspection("pm")).toBe(true);
    expect(canRoleDecideInspection("tech_office")).toBe(true);
    expect(canRoleDecideInspection("admin")).toBe(true);

    expect(canRoleCancelInspectionDraft("site_engineer", "u1", "u1")).toBe(true);
    expect(canRoleCancelInspectionDraft("site_engineer", "u2", "u1")).toBe(false);
    expect(canRoleCancelInspectionDraft("pm", "u2", "u1")).toBe(true);

    expect(canRoleCreateDelay("site_engineer")).toBe(true);
    expect(canRoleCreateDelay("procurement")).toBe(false);
    expect(canRoleManageEot("site_engineer")).toBe(false);
    expect(canRoleManageEot("pm")).toBe(true);
    expect(canRoleManageEot("tech_office")).toBe(true);
    expect(canRoleManageEot("admin")).toBe(true);
  });

  it("enforces attachment lock modes and category privacy for Phase 8 entities", () => {
    expect(getAttachmentLockMode("inspection_request", "draft")).toBe("writable");
    expect(getAttachmentLockMode("inspection_request", "submitted")).toBe("add_only");
    expect(
      getAttachmentLockMode("inspection_request", "approved_with_comments", {
        commentsClosed: false,
      })
    ).toBe("add_only");
    expect(
      getAttachmentLockMode("inspection_request", "approved_with_comments", {
        commentsClosed: true,
      })
    ).toBe("locked");
    expect(getAttachmentLockMode("inspection_request", "approved")).toBe("locked");
    expect(getAttachmentLockMode("inspection_request", "rejected")).toBe("locked");
    expect(getAttachmentLockMode("inspection_request", "cancelled")).toBe("locked");

    expect(getAttachmentLockMode("project_delay", "open")).toBe("writable");
    expect(getAttachmentLockMode("project_delay", "under_review")).toBe("writable");
    expect(getAttachmentLockMode("project_delay", "submitted_eot")).toBe("add_only");
    expect(getAttachmentLockMode("project_delay", "approved")).toBe("locked");
    expect(getAttachmentLockMode("project_delay", "rejected")).toBe("locked");
    expect(getAttachmentLockMode("project_delay", "closed")).toBe("locked");

    // financial_claim_doc hidden from BOTH site_engineer and procurement
    expect(getCategoriesForEntity("project_delay", "site_engineer")).not.toContain(
      "financial_claim_doc"
    );
    expect(getCategoriesForEntity("project_delay", "procurement")).not.toContain(
      "financial_claim_doc"
    );
    expect(getCategoriesForEntity("project_delay", "pm")).toContain(
      "financial_claim_doc"
    );

    // signed_consultant_form hidden from site_engineer upload picker
    expect(
      getCategoriesForEntity("inspection_request", "site_engineer")
    ).not.toContain("signed_consultant_form");
    expect(
      getCategoriesForEntity("inspection_request", "tech_office")
    ).toContain("signed_consultant_form");

    expect(canRoleUploadEntityAttachments("site_engineer", "inspection_request")).toBe(true);
    expect(canRoleUploadEntityAttachments("finance", "inspection_request")).toBe(false);
    expect(canRoleUploadEntityAttachments("procurement", "project_delay")).toBe(false);
  });

  it("maps Phase 8 structured RPC errors cleanly in Arabic and provides AR/EN i18n strings", () => {
    expect(
      mapRpcErrorToArabic("IPC_EVIDENCE_REQUIRED: يجب إرفاق كشف حصر كميات")
    ).toBe("يجب إرفاق كشف حصر كميات");
    expect(
      mapRpcErrorToArabic("SIGNED_FORM_REQUIRED: يجب إرفاق النموذج الموقع")
    ).toBe("يجب إرفاق النموذج الموقع");
    expect(mapRpcErrorToArabic("STALE_STATE: تغيرت حالة السجل")).toBe(
      "تغيرت حالة السجل"
    );
    expect(tFieldQa("ipc_evidence_blocking_title", "en")).toContain(
      "measurement sheet"
    );
    expect(tFieldQa("sum_concurrent_disclaimer", "en")).toContain(
      "concurrent delays"
    );
  });
});
