import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockAuthState = {
  user: null as {
    id: string;
    email?: string;
    user_metadata?: Record<string, unknown>;
  } | null,
  authError: null as { message: string } | null,
  profileRow: null as {
    id: string;
    full_name: string;
    role: string;
    phone: string | null;
    assigned_project_ids: string[] | null;
    is_active: boolean;
  } | null,
  profileError: null as { message: string } | null,
  setRefreshedCookie: false,
  signOutCalledCount: 0,
};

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
  createServerClient: (
    _url: string,
    _key: string,
    options: {
      cookies: {
        getAll: () => Array<{ name: string; value: string }>;
        setAll: (
          cookies: Array<{
            name: string;
            value: string;
            options?: Record<string, unknown>;
          }>
        ) => void;
      };
    }
  ) => ({
    auth: {
      getUser: async () => {
        if (mockAuthState.setRefreshedCookie) {
          options.cookies.setAll([
            {
              name: "sb-test-auth-token",
              value: "refreshed-cookie-val",
              options: { path: "/", httpOnly: true },
            },
          ]);
        }
        return {
          data: { user: mockAuthState.user },
          error: mockAuthState.authError,
        };
      },
      signOut: async () => {
        mockAuthState.signOutCalledCount += 1;
        return { error: null };
      },
    },
    from: (table: string) => {
      if (table !== "user_profiles") {
        throw new Error(`Unexpected table query: ${table}`);
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: mockAuthState.profileRow,
              error: mockAuthState.profileError,
            }),
          }),
        }),
      };
    },
  }),
}));

describe("Proxy & Server Auth Guards — Anonymous, Inactive, and RBAC Enforcement", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test_key";
    mockAuthState.user = null;
    mockAuthState.authError = null;
    mockAuthState.profileRow = null;
    mockAuthState.profileError = null;
    mockAuthState.setRefreshedCookie = false;
    mockAuthState.signOutCalledCount = 0;
  });

  const protectedPages = [
    "/",
    "/projects",
    "/projects/123e4567-e89b-12d3-a456-426614174000",
    "/daily-logs",
    "/quotes",
    "/assistant",
    "/users",
  ];

  const protectedApis = [
    "/api/assistant",
    "/api/site-log",
    "/api/boq/parse-document",
  ];

  it("redirects anonymous users on EVERY protected page to /login while preserving refreshed/cleared cookies", async () => {
    const { proxy } = await import("@/proxy");
    mockAuthState.user = null;
    mockAuthState.setRefreshedCookie = true;

    for (const pagePath of protectedPages) {
      const req = new NextRequest(`http://localhost:3000${pagePath}`);
      const res = await proxy(req);

      expect(res.status).toBe(307);
      const location = res.headers.get("location") ?? "";
      expect(location.startsWith("http://localhost:3000/login")).toBe(true);
      if (pagePath !== "/") {
        expect(new URL(location).searchParams.get("next")).toBe(pagePath);
      }
      expect(res.cookies.get("sb-test-auth-token")?.value).toBe(
        "refreshed-cookie-val"
      );
      expect(res.headers.get("Cache-Control")).toContain("no-store");
    }
  });

  it("returns 401 JSON (NOT redirect) for anonymous requests on EVERY protected API route", async () => {
    const { proxy } = await import("@/proxy");
    mockAuthState.user = null;
    mockAuthState.setRefreshedCookie = true;

    for (const apiPath of protectedApis) {
      const req = new NextRequest(`http://localhost:3000${apiPath}`, {
        method: "POST",
      });
      const res = await proxy(req);

      expect(res.status).toBe(401);
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(res.cookies.get("sb-test-auth-token")?.value).toBe(
        "refreshed-cookie-val"
      );
      const body = (await res.json()) as { error?: string };
      expect(typeof body.error).toBe("string");
    }
  });

  it("allows public allowlist routes (/login, /forgot-password, /reset-password, /auth/confirm, /auth/signout) without redirect loops", async () => {
    const { proxy } = await import("@/proxy");
    mockAuthState.user = null;

    for (const pubPath of [
      "/login",
      "/forgot-password",
      "/reset-password",
      "/auth/confirm",
      "/auth/signout",
    ]) {
      const req = new NextRequest(`http://localhost:3000${pubPath}`);
      const res = await proxy(req);
      expect(res.status).toBe(200);
    }
  });

  it("rejects inactive users across pages (via /auth/signout), Server Actions, and API Route Handlers", async () => {
    vi.resetModules();
    const {
      requirePermission,
      requireActionPermission,
      requireApiPermission,
    } = await import("@/lib/auth");
    const { PERMISSIONS } = await import("@/lib/permissions");

    mockAuthState.user = {
      id: "00000000-0000-0000-0000-000000000099",
      email: "inactive@company.sa",
      user_metadata: { role: "admin" }, // must never be trusted!
    };
    mockAuthState.profileRow = {
      id: "00000000-0000-0000-0000-000000000099",
      full_name: "مستخدم موقوف",
      role: "admin",
      phone: null,
      assigned_project_ids: null,
      is_active: false,
    };

    for (const perm of PERMISSIONS) {
      await expect(requirePermission(perm)).rejects.toThrow(
        "NEXT_REDIRECT:/auth/signout?reason=inactive"
      );

      const actionRes = await requireActionPermission(perm);
      expect(actionRes.ok).toBe(false);
      if (!actionRes.ok) {
        expect(actionRes.status).toBe(403);
      }

      const apiRes = await requireApiPermission(perm);
      expect(apiRes.ok).toBe(false);
      if (!apiRes.ok) {
        expect(apiRes.response.status).toBe(403);
      }
    }

    expect(mockAuthState.signOutCalledCount).toBeGreaterThan(0);
  });

  it("ignores spoofed user_metadata.role='admin' and enforces user_profiles.role='site_engineer'", async () => {
    vi.resetModules();
    const { requirePermission, requireApiPermission } = await import(
      "@/lib/auth"
    );

    mockAuthState.user = {
      id: "00000000-0000-0000-0000-000000000055",
      email: "engineer@company.sa",
      user_metadata: { role: "admin" }, // Spoofed metadata
    };
    mockAuthState.profileRow = {
      id: "00000000-0000-0000-0000-000000000055",
      full_name: "مهندس الموقع",
      role: "site_engineer",
      phone: null,
      assigned_project_ids: [],
      is_active: true,
    };

    // site_engineer opening /projects, /quotes, /assistant, /users redirects to /daily-logs
    await expect(requirePermission("projects:read")).rejects.toThrow(
      "NEXT_REDIRECT:/daily-logs"
    );
    await expect(requirePermission("quotes:read")).rejects.toThrow(
      "NEXT_REDIRECT:/daily-logs"
    );
    await expect(requirePermission("assistant:use")).rejects.toThrow(
      "NEXT_REDIRECT:/daily-logs"
    );
    await expect(requirePermission("users:manage")).rejects.toThrow(
      "NEXT_REDIRECT:/daily-logs"
    );

    // Protected APIs return 403 JSON for site_engineer
    const assistantApi = await requireApiPermission("assistant:use");
    expect(assistantApi.ok).toBe(false);
    if (!assistantApi.ok) {
      expect(assistantApi.response.status).toBe(403);
    }

    // Permitted daily_logs:read succeeds with role = site_engineer (never admin)
    const profile = await requirePermission("daily_logs:read");
    expect(profile.role).toBe("site_engineer");
  });

  it("throws HTTP 403 (NEXT_FORBIDDEN) when a non-site_engineer accesses a forbidden route like /users or /assistant", async () => {
    vi.resetModules();
    const { requirePermission } = await import("@/lib/auth");

    mockAuthState.user = {
      id: "00000000-0000-0000-0000-000000000077",
      email: "finance@company.sa",
    };
    mockAuthState.profileRow = {
      id: "00000000-0000-0000-0000-000000000077",
      full_name: "مسؤول المالية",
      role: "finance",
      phone: null,
      assigned_project_ids: [],
      is_active: true,
    };

    // finance now has assistant:use (Sub-Phase 2C), still forbidden from users:manage
    const financeProfile = await requirePermission("assistant:use");
    expect(financeProfile.role).toBe("finance");
    await expect(requirePermission("users:manage")).rejects.toThrow(
      "NEXT_FORBIDDEN:403"
    );

    // procurement is forbidden from assistant:use
    mockAuthState.profileRow = {
      ...mockAuthState.profileRow,
      role: "procurement",
      full_name: "مسؤول المشتريات",
    };
    vi.resetModules();
    const { requirePermission: requirePermProcurement } = await import(
      "@/lib/auth"
    );
    await expect(requirePermProcurement("assistant:use")).rejects.toThrow(
      "NEXT_FORBIDDEN:403"
    );
  });
});
