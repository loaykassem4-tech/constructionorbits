import { beforeEach, describe, expect, it, vi } from "vitest";

const UUID_ADMIN = "00000000-0000-4000-8000-000000000001";
const UUID_PM = "00000000-0000-4000-8000-000000000002";
const UUID_ENG = "00000000-0000-4000-8000-000000000003";
const UUID_PROC = "00000000-0000-4000-8000-000000000004";
const UUID_REVIEW = "00000000-0000-4000-8000-000000000099";

type MockRow = Record<string, unknown>;

const mockState = {
  user: null as { id: string; email?: string } | null,
  profile: null as {
    id: string;
    full_name: string;
    role: string;
    phone: string | null;
    assigned_project_ids: string[] | null;
    is_active: boolean;
  } | null,
  reviewRow: null as MockRow | null,
  reportingLineRow: null as MockRow | null,
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
};

function makeChain(table: string) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.in = () => chain;
  chain.gte = () => chain;
  chain.lte = () => chain;
  chain.order = () => chain;
  chain.limit = () => chain;
  chain.maybeSingle = async () => {
    if (table === "user_profiles") return { data: mockState.profile, error: null };
    if (table === "performance_reviews") return { data: mockState.reviewRow, error: null };
    if (table === "user_reporting_lines") return { data: mockState.reportingLineRow, error: null };
    return { data: null, error: null };
  };
  chain.then = (
    onFulfilled?: (v: { data: MockRow[]; error: null }) => unknown,
    onRejected?: (e: unknown) => unknown
  ) => Promise.resolve({ data: [], error: null }).then(onFulfilled, onRejected);
  return chain;
}

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  forbidden: () => {
    throw new Error("NEXT_FORBIDDEN:403");
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], set: vi.fn() }),
  headers: async () => new Headers({ host: "localhost:3000" }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: mockState.user }, error: null }),
      signOut: async () => ({ error: null }),
    },
    from: (table: string) => makeChain(table),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      mockState.rpcCalls.push({ fn, args });
      return { data: null, error: null };
    },
  }),
}));

function setRole(id: string, role: string) {
  mockState.user = { id, email: `${role}@example.com` };
  mockState.profile = {
    id,
    full_name: `User ${role}`,
    role,
    phone: null,
    assigned_project_ids: null,
    is_active: true,
  };
}

describe("Phase 6C — Performance Review Visibility, Print 404 & Action Guards", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test_key";
    mockState.user = null;
    mockState.profile = null;
    mockState.reviewRow = null;
    mockState.reportingLineRow = null;
    mockState.rpcCalls = [];
  });

  it("enforces Rule 3 read matrix via canUserReadReview", async () => {
    const { canUserReadReview } = await import("@/lib/reviews-data");
    const directReports = new Set([UUID_ENG]);

    // admin reads everything
    expect(
      canUserReadReview({
        callerId: UUID_ADMIN,
        callerRole: "admin",
        revieweeId: UUID_ENG,
        reviewerId: UUID_PM,
        status: "draft",
        directReportIds: new Set(),
      })
    ).toBe(true);

    // employee CANNOT read own draft
    expect(
      canUserReadReview({
        callerId: UUID_ENG,
        callerRole: "site_engineer",
        revieweeId: UUID_ENG,
        reviewerId: UUID_PM,
        status: "draft",
        directReportIds: new Set(),
      })
    ).toBe(false);

    // employee CAN read own published
    expect(
      canUserReadReview({
        callerId: UUID_ENG,
        callerRole: "site_engineer",
        revieweeId: UUID_ENG,
        reviewerId: UUID_PM,
        status: "published",
        directReportIds: new Set(),
      })
    ).toBe(true);

    // employee CANNOT read another's published review
    expect(
      canUserReadReview({
        callerId: UUID_ENG,
        callerRole: "site_engineer",
        revieweeId: UUID_PROC,
        reviewerId: UUID_ADMIN,
        status: "published",
        directReportIds: new Set(),
      })
    ).toBe(false);

    // pm CAN read own authored draft
    expect(
      canUserReadReview({
        callerId: UUID_PM,
        callerRole: "pm",
        revieweeId: UUID_ENG,
        reviewerId: UUID_PM,
        status: "draft",
        directReportIds: directReports,
      })
    ).toBe(true);

    // pm CANNOT read another author's draft
    expect(
      canUserReadReview({
        callerId: UUID_PM,
        callerRole: "pm",
        revieweeId: UUID_ENG,
        reviewerId: UUID_ADMIN,
        status: "draft",
        directReportIds: directReports,
      })
    ).toBe(false);

    // pm CAN read published review of direct report
    expect(
      canUserReadReview({
        callerId: UUID_PM,
        callerRole: "pm",
        revieweeId: UUID_ENG,
        reviewerId: UUID_ADMIN,
        status: "published",
        directReportIds: directReports,
      })
    ).toBe(true);

    // pm CANNOT read published review of non-report
    expect(
      canUserReadReview({
        callerId: UUID_PM,
        callerRole: "pm",
        revieweeId: UUID_PROC,
        reviewerId: UUID_ADMIN,
        status: "published",
        directReportIds: directReports,
      })
    ).toBe(false);
  });

  it("getReviewForPrint returns notFound (404) for invalid UUID, missing ID, own draft, and unauthorized review", async () => {
    const { getReviewForPrint } = await import("@/lib/reviews-data");
    const engCaller = {
      id: UUID_ENG,
      email: "eng@example.com",
      full_name: "Eng",
      role: "site_engineer" as const,
      phone: null,
      assigned_project_ids: [],
      is_active: true as const,
    };

    expect(await getReviewForPrint(engCaller, "not-a-uuid")).toEqual({
      notFound: true,
    });

    // Missing row
    mockState.reviewRow = null;
    expect(await getReviewForPrint(engCaller, UUID_REVIEW)).toEqual({
      notFound: true,
    });

    // Own draft -> 404
    mockState.reviewRow = {
      id: UUID_REVIEW,
      period_type: "month",
      period_start: "2026-12-01",
      period_end: "2026-12-31",
      reviewee_id: UUID_ENG,
      reviewer_id: UUID_PM,
      rating: 4,
      kpi_snapshot: {},
      status: "draft",
    };
    expect(await getReviewForPrint(engCaller, UUID_REVIEW)).toEqual({
      notFound: true,
    });

    // Another employee's published review -> 404
    mockState.reviewRow = {
      ...mockState.reviewRow,
      reviewee_id: UUID_PROC,
      status: "published",
    };
    expect(await getReviewForPrint(engCaller, UUID_REVIEW)).toEqual({
      notFound: true,
    });
  });

  it("blocks self-review and blocks pm from reviewing non-reports", async () => {
    vi.resetModules();
    setRole(UUID_PM, "pm");
    const { upsertDraftReviewAction } = await import(
      "@/app/(dashboard)/team/reviews/actions"
    );

    // Self-review blocked
    const selfRes = await upsertDraftReviewAction({
      revieweeId: UUID_PM,
      periodType: "month",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      rating: 5,
    });
    expect(selfRes.ok).toBe(false);
    expect(mockState.rpcCalls).toHaveLength(0);

    // Non-report blocked for pm
    mockState.reportingLineRow = null;
    const nonReportRes = await upsertDraftReviewAction({
      revieweeId: UUID_PROC,
      periodType: "month",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      rating: 4,
    });
    expect(nonReportRes.ok).toBe(false);
    expect(mockState.rpcCalls).toHaveLength(0);
  });

  it("blocks non-admin roles from modifying user roles via adminSetUserRoleAction", async () => {
    for (const nonAdmin of [
      "pm",
      "tech_office",
      "finance",
      "procurement",
      "site_engineer",
    ]) {
      vi.resetModules();
      mockState.rpcCalls = [];
      setRole(UUID_PM, nonAdmin);
      const { adminSetUserRoleAction } = await import(
        "@/app/(dashboard)/team/actions"
      );
      const res = await adminSetUserRoleAction({
        targetUserId: UUID_ENG,
        role: "admin",
        isActive: true,
      });
      expect(res.ok).toBe(false);
      expect(mockState.rpcCalls).toHaveLength(0);
    }
  });
});
