import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  queriedTables: [] as string[],
  tableData: {} as Record<string, MockRow[]>,
  capturedWebhookBody: null as Record<string, unknown> | null,
  webhookCallCount: 0,
};

function makeQueryChain(table: string) {
  const resolveResult = async () => ({
    data: mockState.tableData[table] ?? [],
    error: null,
  });

  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.neq = () => chain;
  chain.order = () => chain;
  chain.limit = () => chain;
  chain.maybeSingle = async () => ({
    data: table === "user_profiles" ? mockState.profile : null,
    error: null,
  });
  chain.then = (
    onFulfilled?: (v: { data: MockRow[]; error: null }) => unknown,
    onRejected?: (e: unknown) => unknown
  ) => resolveResult().then(onFulfilled, onRejected);
  return chain;
}

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  forbidden: () => {
    throw new Error("NEXT_FORBIDDEN:403");
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [],
    set: vi.fn(),
  }),
  headers: async () => new Headers({ host: "localhost:3000" }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: mockState.user },
        error: null,
      }),
      signOut: async () => ({ error: null }),
    },
    from: (table: string) => {
      mockState.queriedTables.push(table);
      return makeQueryChain(table);
    },
  }),
}));

function setSessionRole(id: string, role: string) {
  mockState.user = { id, email: `${role}@example.com` };
  mockState.profile = {
    id,
    full_name: `Test ${role}`,
    role,
    phone: null,
    assigned_project_ids: null,
    is_active: true,
  };
}

function seedOperationalTables() {
  mockState.tableData = {
    v_project_evm_rollup: [
      {
        project_id: "p1",
        parent_project_id: null,
        is_subproject: false,
        subprojects_count: 0,
        total_contract_value: 1_000_000,
        total_budget_bac: 800_000,
        total_pv: 400_000,
        total_ev: 380_000,
        total_ac: 390_000,
        cost_variance_cv: -10_000,
        schedule_variance_sv: -20_000,
        cpi: 0.97,
        spi: 0.95,
        eac: 824_742,
      },
    ],
    v_boq_margin_and_risk_alerts: [
      {
        boq_item_id: "b1",
        project_id: "p1",
        item_code: "ELEC-01",
        title: "MV Switchgear",
        contract_total: 1_000_000,
        bac: 800_000,
        earned_value_ev: 380_000,
        actual_cost_ac: 390_000,
        is_unbudgeted: false,
        is_loss_item: false,
        projected_margin_sar: 180_000,
        projected_margin_pct: 18,
        is_qty_overrun: false,
        is_cost_overrun: false,
        is_price_drift: false,
      },
    ],
    v_custody_holder_balances: [
      {
        custody_holder_id: "ch1",
        holder_code: "C-01",
        full_name: "Secret Custody Holder",
        is_active: true,
        total_issued: 50_000,
        total_spent_and_settled: 55_000,
        total_returned: 0,
        total_reimbursed: 0,
        current_balance: -5_000,
        is_negative_balance: true,
      },
    ],
    v_permanent_unallocated_costs: [
      {
        sheet_id: "ps1",
        sheet_number: "PAY-001",
        period_start: "2026-12-01",
        period_end: "2026-12-31",
        worker_id: "w1",
        worker_code: "W-01",
        full_name: "Permanent Staff Member",
        specialty: "Electrician",
        unallocated_days: 5,
        unallocated_cost: 2_500,
      },
    ],
    payroll_sheets: [
      {
        id: "ps1",
        sheet_number: "PAY-001",
        sheet_type: "permanent_allocation",
        project_id: "p1",
        period_start: "2026-12-01",
        period_end: "2026-12-31",
        status: "approved",
        total_net_payable: 42_000,
        total_paid_amount: 0,
        payment_status: "unpaid",
        approved_at: "2026-12-20",
      },
    ],
    ipc_certificates: [
      {
        id: "ipc1",
        project_id: "p1",
        ipc_number: 1,
        certificate_type: "interim",
        period_from: "2026-11-01",
        period_to: "2026-11-30",
        status: "approved",
        gross_amount: 200_000,
        taxable_amount: 180_000,
        vat_amount: 27_000,
        net_payable: 207_000,
        approved_at: "2026-12-01",
        paid_at: null,
      },
    ],
    actual_costs: [
      {
        boq_item_id: "b1",
        cost_date: "2026-12-10",
        amount: 100_000,
        gross_amount: 115_000,
      },
    ],
    v_procurement_risk_alerts: [
      {
        procurement_item_id: "pr1",
        project_id: "p1",
        item_name: "Transformer 1500kVA",
        discipline: "electrical",
        status: "ordered",
        po_number: "PO-101",
        lead_time_days: 90,
        required_on_site_date: "2027-01-15",
        expected_delivery: "2027-01-25",
        at_risk_delay_days: 10,
        risk_status: "at_risk",
        is_po_overdue: false,
      },
    ],
    p6_import_batches: [
      {
        id: "batch1",
        project_id: "p1",
        proj_short_name: "COC-P1",
        data_date: "2026-12-15",
      },
    ],
    v_p6_active_activities: [
      {
        p6_task_id: "t1",
        task_code: "A100",
        task_name: "Install Switchgear",
        status_code: "TK_Active",
        day_hr_cnt: 8,
        total_float_hr_cnt: 0,
        remain_drtn_hr_cnt: 40,
        target_end_date: "2026-12-10",
        early_end_date: "2026-12-10",
        is_critical: true,
      },
    ],
    site_daily_logs: [
      {
        id: "log1",
        project_id: "p1",
        log_date: "2026-12-28",
        labor_count: 14,
        status: "submitted",
        notes: "Cable tray work ongoing",
      },
    ],
  };
}

describe("POST /api/assistant (RBAC, anti-spoofing, and role-filtered payloads)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test_key";
    process.env.N8N_READ_AGENT_WEBHOOK = "https://n8n.example.com/webhook/copilot";
    process.env.N8N_WEBHOOK_SECRET = "test-webhook-secret";

    mockState.user = null;
    mockState.profile = null;
    mockState.queriedTables = [];
    mockState.capturedWebhookBody = null;
    mockState.webhookCallCount = 0;
    seedOperationalTables();

    globalThis.fetch = vi.fn(async (_url, init) => {
      mockState.webhookCallCount += 1;
      if (init && typeof init.body === "string") {
        mockState.capturedWebhookBody = JSON.parse(init.body) as Record<
          string,
          unknown
        >;
      }
      return new Response(JSON.stringify({ answer: "OK from Copilot" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.N8N_READ_AGENT_WEBHOOK;
    delete process.env.N8N_WEBHOOK_SECRET;
  });

  async function callPost(payload: Record<string, unknown>) {
    const { POST } = await import("@/app/api/assistant/route");
    return POST(
      new Request("http://localhost:3000/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
    );
  }

  it("returns 401 when unauthenticated and never calls webhook", async () => {
    const res = await callPost({ question: "Status?" });
    expect(res.status).toBe(401);
    expect(mockState.webhookCallCount).toBe(0);
  });

  it("returns 403 for site_engineer, procurement, and unknown role and never calls webhook", async () => {
    for (const forbiddenRole of ["site_engineer", "procurement", "guest_role"]) {
      mockState.webhookCallCount = 0;
      setSessionRole(`u-${forbiddenRole}`, forbiddenRole);
      const res = await callPost({
        question: "Give me payroll totals",
        role: "admin",
      });
      expect(res.status).toBe(403);
      expect(mockState.webhookCallCount).toBe(0);
    }
  });

  it("ignores client-supplied role, user_id, and fake numbers", async () => {
    setSessionRole("real-tech-id", "tech_office");
    const res = await callPost({
      question: "What is my project margin?",
      language: "en",
      role: "admin",
      user_id: "spoofed-admin-id",
      caller: { user_id: "spoofed", role: "admin" },
      revenue: 999_999_999,
      cashflow: { peakDeficit: 0 },
    });

    expect(res.status).toBe(200);
    expect(mockState.capturedWebhookBody).not.toBeNull();
    expect(mockState.capturedWebhookBody!.caller).toEqual({
      user_id: "real-tech-id",
      role: "tech_office",
    });
    expect(mockState.capturedWebhookBody!.language).toBe("en");
    expect(mockState.capturedWebhookBody!.untrusted_data_notice).toBeTruthy();

    // Ensure spoofed revenue never leaked into What-If engine
    const orSummaries = mockState.capturedWebhookBody!
      .or_engine_summaries as Record<string, Record<string, unknown>>;
    expect((orSummaries.what_if_10_20.inputs as Record<string, unknown>).revenue).toBe(
      1_000_000
    );
  });

  it("rejects questions longer than 2000 characters with 400", async () => {
    setSessionRole("u-admin", "admin");
    const res = await callPost({
      question: "a".repeat(2001),
      language: "en",
    });
    expect(res.status).toBe(400);
    expect(mockState.webhookCallCount).toBe(0);
  });

  it("sends full executive OR + operational context to admin and pm", async () => {
    for (const role of ["admin", "pm"] as const) {
      mockState.queriedTables = [];
      mockState.capturedWebhookBody = null;
      setSessionRole(`u-${role}`, role);

      const res = await callPost({ question: "Executive summary", language: "ar" });
      expect(res.status).toBe(200);

      const ctx = mockState.capturedWebhookBody!.context as Record<string, unknown>;
      expect(Object.keys(ctx)).toEqual(
        expect.arrayContaining([
          "project_evm_rollup",
          "boq_margin_and_risk_alerts",
          "custody_holder_balances",
          "permanent_unallocated_costs",
          "rls_recent_logs",
        ])
      );

      const orSummaries = mockState.capturedWebhookBody!
        .or_engine_summaries as Record<string, unknown>;
      expect(Object.keys(orSummaries)).toEqual(
        expect.arrayContaining([
          "what_if_10_20",
          "schedule_risk",
          "cashflow_deficit_60d",
          "staff_utilization",
        ])
      );
    }
  });

  it("sends finance-scoped payload (IPCs, AC summary, custody, unpaid payroll, cashflow) without BOQ/P6/What-If", async () => {
    setSessionRole("u-finance", "finance");
    const res = await callPost({ question: "Cashflow deficit?", language: "ar" });
    expect(res.status).toBe(200);

    const ctx = mockState.capturedWebhookBody!.context as Record<string, unknown>;
    expect(Object.keys(ctx)).toEqual(
      expect.arrayContaining([
        "ipcs",
        "actual_costs_summary",
        "custody_holder_balances",
        "approved_unpaid_payroll_sheets",
        "permanent_unallocated_costs",
      ])
    );
    expect(ctx).not.toHaveProperty("boq_margin_and_risk_alerts");

    const orSummaries = mockState.capturedWebhookBody!
      .or_engine_summaries as Record<string, unknown>;
    expect(orSummaries).toHaveProperty("cashflow_deficit_60d");
    expect(orSummaries).toHaveProperty("staff_utilization");
    expect(orSummaries).not.toHaveProperty("what_if_10_20");
    expect(orSummaries).not.toHaveProperty("schedule_risk");
  });

  it("sends ZERO payroll, custody, cashflow, or IPC data to tech_office", async () => {
    setSessionRole("u-tech", "tech_office");
    const res = await callPost({ question: "BOQ and schedule risks", language: "en" });
    expect(res.status).toBe(200);

    // Must never even query sensitive financial tables
    expect(mockState.queriedTables).not.toContain("payroll_sheets");
    expect(mockState.queriedTables).not.toContain("v_custody_holder_balances");
    expect(mockState.queriedTables).not.toContain("v_permanent_unallocated_costs");
    expect(mockState.queriedTables).not.toContain("ipc_certificates");
    expect(mockState.queriedTables).not.toContain("custody_ledger");

    const serialized = JSON.stringify(mockState.capturedWebhookBody);
    expect(serialized).not.toContain("Secret Custody Holder");
    expect(serialized).not.toContain("Permanent Staff Member");
    expect(serialized).not.toContain("PAY-001");
    expect(serialized).not.toContain("custody_holder_balances");
    expect(serialized).not.toContain("approved_unpaid_payroll_sheets");
    expect(serialized).not.toContain("permanent_unallocated_costs");
    expect(serialized).not.toContain("cashflow_deficit_60d");
    expect(serialized).not.toContain("staff_utilization");

    const ctx = mockState.capturedWebhookBody!.context as Record<string, unknown>;
    expect(Object.keys(ctx)).toEqual(
      expect.arrayContaining([
        "boq_margin_and_risk_alerts",
        "procurement_alerts",
        "rls_recent_logs",
      ])
    );

    const orSummaries = mockState.capturedWebhookBody!
      .or_engine_summaries as Record<string, unknown>;
    expect(orSummaries).toHaveProperty("what_if_10_20");
    expect(orSummaries).toHaveProperty("schedule_risk");
  });
});
