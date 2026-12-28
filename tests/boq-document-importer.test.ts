import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyDuplicateCodeValidation,
  buildImportPayload,
  decodeCsvBuffer,
  normalizeExtractedBoqRows,
  parseBoqCsvBuffer,
  revalidateParsedBoqRow,
} from "@/lib/boq-parser";

const mockRequireActionPermission = vi.fn();

vi.mock("@/lib/auth", () => ({
  requireActionPermission: (...args: unknown[]) =>
    mockRequireActionPermission(...args),
}));

const VALID_PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");
const ORIGIN = "http://localhost:3000";

function makeUploadRequest(
  file: File,
  options?: { origin?: string; contentLength?: string }
): NextRequest {
  const formData = new FormData();
  formData.append("file", file);

  const headers = new Headers();
  headers.set("host", "localhost:3000");
  if (options?.origin !== undefined) {
    if (options.origin) headers.set("origin", options.origin);
  } else {
    headers.set("origin", ORIGIN);
  }
  if (options?.contentLength) {
    headers.set("content-length", options.contentLength);
  }

  return new NextRequest(`${ORIGIN}/api/boq/parse-document`, {
    method: "POST",
    headers,
    body: formData,
  });
}

describe("normalizeExtractedBoqRows (AI output runtime normalization)", () => {
  it("parses Arabic digits & separators, flags literal zero vs missing qty, and warns on total mismatch", () => {
    const result = normalizeExtractedBoqRows(
      [
        {
          item_code: "E-01",
          description: "توريد وتركيب كابلات كهربائية",
          unit: "م.ط",
          contract_qty: "١٬٢٠٠٫٥",
          contract_unit_price: "١٠٫٠٠",
          total_price: "١٢٬٠٠٥٫٠٠",
          discipline: null,
          section_code: "SEC-E",
          approved_manufacturers: "الرياض للكابلات",
          source_page: "2",
        },
        {
          item_code: "E-02",
          description: "بند بكمية صفر مكتوبة صراحة",
          unit: "عدد",
          contract_qty: "٠",
          contract_unit_price: "250",
          total_price: "0",
          discipline: "electrical",
          section_code: null,
          approved_manufacturers: null,
          source_page: "2",
        },
        {
          item_code: "E-03",
          description: "بند بكمية ناقصة لا يجب تحويلها إلى صفر",
          unit: "عدد",
          contract_qty: null,
          contract_unit_price: "100",
          total_price: null,
          discipline: "electrical",
          section_code: null,
          approved_manufacturers: null,
          source_page: "3",
        },
        {
          item_code: "E-04",
          description: "بند بإجمالي مختلف عن الكمية في السعر",
          unit: "م٢",
          contract_qty: "5",
          contract_unit_price: "100",
          total_price: "700",
          discipline: "civil",
          section_code: null,
          approved_manufacturers: null,
          source_page: "3",
        },
      ],
      "boq.pdf"
    );

    expect(result.rows).toHaveLength(4);

    // Arabic digits & separators
    const e01 = result.rows[0];
    expect(e01.contract_qty).toBe(1200.5);
    expect(e01.contract_unit_price).toBe(10);
    expect(e01.computedTotal).toBe(12005);
    expect(e01.is_zero_qty).toBe(false);
    expect(e01.errors).toEqual([]);
    expect(e01.warnings).toEqual([]);
    expect(e01.sheetName).toBe("boq.pdf (ص 2)");

    // Literal zero qty
    const e02 = result.rows[1];
    expect(e02.contract_qty).toBe(0);
    expect(e02.is_zero_qty).toBe(true);
    expect(e02.errors).toEqual([]);

    // Missing qty MUST stay null and produce a blocking error (never silently 0)
    const e03 = result.rows[2];
    expect(e03.contract_qty).toBeNull();
    expect(e03.is_zero_qty).toBe(false);
    expect(e03.errors.some((e) => e.includes("الكمية"))).toBe(true);

    // total_price mismatch warning
    const e04 = result.rows[3];
    expect(e04.computedTotal).toBe(500);
    expect(e04.warnings.some((w) => w.includes("لا يساوي"))).toBe(true);
  });

  it("flags duplicate item codes and clears errors after inline edit revalidation", () => {
    const result = normalizeExtractedBoqRows(
      [
        {
          item_code: "M-1",
          description: "مروحة تهوية",
          unit: "عدد",
          contract_qty: "2",
          contract_unit_price: "500",
          total_price: "1000",
          discipline: "mechanical",
        },
        {
          item_code: "M-1",
          description: "مضخة مياه",
          unit: "عدد",
          contract_qty: "1",
          contract_unit_price: "1000",
          total_price: "1000",
          discipline: "plumbing",
        },
      ],
      "mech.pdf"
    );

    const initialPayload = buildImportPayload(result.rows, 0);
    expect(initialPayload.blockingErrorCount).toBe(2);

    // Simulate inline edit fixing the duplicate code and changing qty
    const updatedRows = result.rows.map((row, idx) =>
      idx === 1
        ? revalidateParsedBoqRow({ ...row, item_code: "P-1", contract_qty: 3 })
        : { ...row, errors: [...row.errors] }
    );
    applyDuplicateCodeValidation(updatedRows);

    const fixedPayload = buildImportPayload(updatedRows, 0);
    expect(fixedPayload.blockingErrorCount).toBe(0);
    expect(updatedRows[1].computedTotal).toBe(3000);
    expect(updatedRows[1].warnings.some((w) => w.includes("لا يساوي"))).toBe(
      true
    );
  });
});

describe("Arabic CSV decoding and parsing", () => {
  it("decodes UTF-8 Arabic CSV correctly", () => {
    const csv =
      "\uFEFFكود البند,وصف البند,الوحدة,الكمية,سعر الوحدة\n" +
      "C-1,أعمال خرسانة مسلحة,م3,10,450\n";
    const utf8Bytes = new TextEncoder().encode(csv);

    expect(decodeCsvBuffer(utf8Bytes)).toContain("أعمال خرسانة مسلحة");
    const parsed = parseBoqCsvBuffer(utf8Bytes);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].item_code).toBe("C-1");
    expect(parsed.rows[0].description).toContain("أعمال خرسانة مسلحة");
    expect(parsed.rows[0].contract_qty).toBe(10);
    expect(parsed.rows[0].contract_unit_price).toBe(450);
  });

  it("falls back to windows-1256 for legacy Arabic CSV bytes", () => {
    // Byte mapping for Arabic header/value in windows-1256:
    // "م,الوصف,الوحدة,الكمية,السعر\n1,بند,م,2,50"
    const win1256Bytes = Uint8Array.from([
      // م
      0xe3, 0x2c,
      // الوصف
      0xc7, 0xe1, 0xe6, 0xd5, 0xdd, 0x2c,
      // الوحدة
      0xc7, 0xe1, 0xe6, 0xcd, 0xcf, 0xc9, 0x2c,
      // الكمية
      0xc7, 0xe1, 0xdf, 0xe3, 0xed, 0xc9, 0x2c,
      // السعر
      0xc7, 0xe1, 0xd3, 0xda, 0xd1, 0x0a,
      // 1,
      0x31, 0x2c,
      // بند,
      0xc8, 0xe4, 0xcf, 0x2c,
      // م,
      0xe3, 0x2c,
      // 2,50
      0x32, 0x2c, 0x35, 0x30,
    ]);

    expect(decodeCsvBuffer(win1256Bytes)).toContain("الوصف");
    const parsed = parseBoqCsvBuffer(win1256Bytes);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].description).toBe("بند");
    expect(parsed.rows[0].unit).toBe("م");
    expect(parsed.rows[0].contract_qty).toBe(2);
    expect(parsed.rows[0].contract_unit_price).toBe(50);
  });
});

describe("POST /api/boq/parse-document", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.GEMINI_BOQ_MODEL = "gemini-2.5-flash";
    process.env.BOQ_MAX_UPLOAD_MB = "4";
    mockRequireActionPermission.mockReset();
    mockRequireActionPermission.mockResolvedValue({
      ok: true,
      profile: {
        id: "user-1",
        email: "pm@company.sa",
        full_name: "مدير المشروع",
        role: "project_manager",
        phone: null,
        assigned_project_ids: [],
        is_active: true,
      },
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("rejects unauthorized users with 403 JSON", async () => {
    mockRequireActionPermission.mockResolvedValueOnce({
      ok: false,
      status: 403,
      error: "ليس لديك صلاحية للوصول إلى هذا المورد أو تنفيذ هذا الإجراء.",
    });

    const { POST } = await import("@/app/api/boq/parse-document/route");
    const file = new File([VALID_PDF_BYTES], "boq.pdf", {
      type: "application/pdf",
    });
    const res = await POST(makeUploadRequest(file));

    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe("FORBIDDEN");
  });

  it("rejects oversized files with 413", async () => {
    process.env.BOQ_MAX_UPLOAD_MB = "1";
    const { POST } = await import("@/app/api/boq/parse-document/route");
    const bigBuffer = Buffer.alloc(1024 * 1024 + 100, 0x20);
    bigBuffer.write("%PDF-1.4", 0, "ascii");
    const file = new File([bigBuffer], "huge.pdf", { type: "application/pdf" });

    const res = await POST(makeUploadRequest(file));
    expect(res.status).toBe(413);
    const body = (await res.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe("FILE_TOO_LARGE");
  });

  it("rejects fake file types that fail magic bytes check", async () => {
    const { POST } = await import("@/app/api/boq/parse-document/route");
    const fakePdf = new File(["not really a pdf"], "fake.pdf", {
      type: "application/pdf",
    });

    const res = await POST(makeUploadRequest(fakePdf));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe("UNSUPPORTED_FILE_TYPE");
  });

  it("returns 502 on corrupted JSON returned by Gemini", async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: { parts: [{ text: "{corrupted json..." }] },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const { POST } = await import("@/app/api/boq/parse-document/route");
    const file = new File([VALID_PDF_BYTES], "boq.pdf", {
      type: "application/pdf",
    });
    const res = await POST(makeUploadRequest(file));

    expect(res.status).toBe(502);
    const body = (await res.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe("AI_INVALID_JSON");
  });

  it("returns 422 on truncated Gemini response (MAX_TOKENS)", async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "MAX_TOKENS",
              content: { parts: [{ text: '{"items":[{"item_code":"1"' }] },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const { POST } = await import("@/app/api/boq/parse-document/route");
    const file = new File([VALID_PDF_BYTES], "boq.pdf", {
      type: "application/pdf",
    });
    const res = await POST(makeUploadRequest(file));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe("AI_TRUNCATED_RESPONSE");
  });

  it("sends x-goog-api-key header (never in URL) and returns normalized BOQ result", async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      items: [
                        {
                          item_code: "E-101",
                          description: "توريد وتركيب لوحة توزيع رئيسية",
                          unit: "عدد",
                          contract_qty: "٢",
                          contract_unit_price: "٥٠٬٠٠٠",
                          total_price: "١٠٠٬٠٠٠",
                          discipline: "electrical",
                          section_code: "S-1",
                          approved_manufacturers: "ABB",
                          source_page: "1",
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    globalThis.fetch = fetchSpy;

    const { POST } = await import("@/app/api/boq/parse-document/route");
    const file = new File([VALID_PDF_BYTES], "electrical.pdf", {
      type: "application/pdf",
    });
    const res = await POST(makeUploadRequest(file));

    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(calledUrl).not.toContain("test-gemini-key");
    const sentHeaders = new Headers(calledInit.headers);
    expect(sentHeaders.get("x-goog-api-key")).toBe("test-gemini-key");

    const body = (await res.json()) as {
      ok: boolean;
      result: { rows: Array<{ item_code: string; contract_qty: number; contract_unit_price: number; computedTotal: number }> };
    };
    expect(body.ok).toBe(true);
    expect(body.result.rows).toHaveLength(1);
    expect(body.result.rows[0].item_code).toBe("E-101");
    expect(body.result.rows[0].contract_qty).toBe(2);
    expect(body.result.rows[0].contract_unit_price).toBe(50000);
    expect(body.result.rows[0].computedTotal).toBe(100000);
  });
});
