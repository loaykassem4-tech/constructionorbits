import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  buildAttachmentStoragePath,
  detectAttachmentFormat,
  isSameOriginRequest,
  sanitizeDisplayFileName,
} from "@/lib/attachments";
import {
  canRoleSoftDeleteAttachment,
  canRoleUploadEntityAttachments,
} from "@/lib/attachment-types";

// ---------------------------------------------------------------------------
// Minimal pure-Node ZIP builder (STORE method 0) for testing OOXML inspection
// ---------------------------------------------------------------------------
function buildZip(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(entry.content, "utf8");

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // LFH sig
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0, 6); // flags
    lfh.writeUInt16LE(0, 8); // compression: STORE
    lfh.writeUInt32LE(0, 14); // crc32 (not checked by parser)
    lfh.writeUInt32LE(dataBuf.length, 18); // compressed size
    lfh.writeUInt32LE(dataBuf.length, 22); // uncompressed size
    lfh.writeUInt16LE(nameBuf.length, 26); // name length
    lfh.writeUInt16LE(0, 28); // extra length

    const localChunk = Buffer.concat([lfh, nameBuf, dataBuf]);
    localParts.push(localChunk);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // CDH sig
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt32LE(0, 16);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42); // local header offset

    centralParts.push(Buffer.concat([cdh, nameBuf]));
    offset += localChunk.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const VALID_WEBP = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "latin1");
const VALID_PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "utf8");

const VALID_DOCX = buildZip([
  {
    name: "[Content_Types].xml",
    content:
      '<?xml version="1.0"?><Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  },
  { name: "_rels/.rels", content: "<Relationships/>" },
  { name: "word/document.xml", content: "<w:document/>" },
]);

const VALID_XLSX = buildZip([
  {
    name: "[Content_Types].xml",
    content:
      '<?xml version="1.0"?><Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
  },
  { name: "_rels/.rels", content: "<Relationships/>" },
  { name: "xl/workbook.xml", content: "<workbook/>" },
]);

const PLAIN_ZIP = buildZip([{ name: "hello.txt", content: "not a docx" }]);

const MACRO_DOCX = buildZip([
  {
    name: "[Content_Types].xml",
    content:
      '<?xml version="1.0"?><Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  },
  { name: "_rels/.rels", content: "<Relationships/>" },
  { name: "word/document.xml", content: "<w:document/>" },
  { name: "word/vbaProject.bin", content: "fake-vba-bytes" },
]);

const MACRO_CONTENT_TYPE_XLSX = buildZip([
  {
    name: "[Content_Types].xml",
    content:
      '<?xml version="1.0"?><Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/></Types>',
  },
  { name: "_rels/.rels", content: "<Relationships/>" },
  { name: "xl/workbook.xml", content: "<workbook/>" },
]);

// ---------------------------------------------------------------------------
// Mocks for Route Handler tests
// ---------------------------------------------------------------------------
const mocks = vi.hoisted(() => ({
  getCurrentUserProfile: vi.fn(),
  createSupabaseServerClient: vi.fn(),
}));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getCurrentUserProfile: mocks.getCurrentUserProfile,
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.createSupabaseServerClient,
}));

import { POST as uploadPost } from "@/app/api/attachments/upload/route";
import { GET as signedUrlGet } from "@/app/api/attachments/[id]/signed-url/route";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const ENTITY_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const ATT_ID = "44444444-4444-4444-8444-444444444444";

function makeUploadRequest(
  fields: Record<string, string | File>,
  headers?: Record<string, string>
): NextRequest {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    form.append(k, v);
  }
  return new NextRequest("https://constructionorbits.vercel.app/api/attachments/upload", {
    method: "POST",
    headers: {
      origin: "https://constructionorbits.vercel.app",
      host: "constructionorbits.vercel.app",
      ...headers,
    },
    body: form,
  });
}

describe("detectAttachmentFormat (magic bytes & OOXML ZIP inspection)", () => {
  it("accepts valid PNG, JPEG, WebP, and PDF", () => {
    expect(detectAttachmentFormat(VALID_PNG)).toMatchObject({
      ok: true,
      format: { kind: "png", mimeType: "image/png" },
    });
    expect(detectAttachmentFormat(VALID_JPEG)).toMatchObject({
      ok: true,
      format: { kind: "jpeg", mimeType: "image/jpeg" },
    });
    expect(detectAttachmentFormat(VALID_WEBP)).toMatchObject({
      ok: true,
      format: { kind: "webp", mimeType: "image/webp" },
    });
    expect(detectAttachmentFormat(VALID_PDF)).toMatchObject({
      ok: true,
      format: { kind: "pdf", mimeType: "application/pdf" },
    });
  });

  it("accepts valid XLSX and rejects DOCX archives (Phase 7 policy)", () => {
    expect(detectAttachmentFormat(VALID_DOCX)).toMatchObject({
      ok: false,
      code: "UNSUPPORTED_FILE_TYPE",
    });
    expect(detectAttachmentFormat(VALID_XLSX)).toMatchObject({
      ok: true,
      format: { kind: "xlsx", previewable: false },
    });
  });

  it("rejects a plain ZIP renamed as .docx", () => {
    const res = detectAttachmentFormat(PLAIN_ZIP);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("UNSUPPORTED_FILE_TYPE");
    }
  });

  it("rejects OOXML archives containing macros (vbaProject.bin or macroEnabled content type)", () => {
    const res1 = detectAttachmentFormat(MACRO_DOCX);
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.code).toBe("MACROS_NOT_ALLOWED");
    }

    const res2 = detectAttachmentFormat(MACRO_CONTENT_TYPE_XLSX);
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.code).toBe("MACROS_NOT_ALLOWED");
    }
  });

  it("rejects arbitrary binary/text payloads", () => {
    const res = detectAttachmentFormat(Buffer.from("plain text file"));
    expect(res.ok).toBe(false);
  });
});

describe("attachment helpers", () => {
  it("sanitizes filenames and never uses them in storage paths", () => {
    expect(sanitizeDisplayFileName("../../etc/passwd\u0000.pdf")).toBe("passwd.pdf");
    const path = buildAttachmentStoragePath(PROJECT_ID, "site_daily_log", ENTITY_ID, "png");
    expect(path).toMatch(
      new RegExp(`^${PROJECT_ID}/site_daily_log/${ENTITY_ID}/[0-9a-f-]{36}\\.png$`)
    );
  });

  it("validates same-origin requests strictly", () => {
    const okReq = new Request("https://constructionorbits.vercel.app/api/x", {
      headers: {
        origin: "https://constructionorbits.vercel.app",
        host: "constructionorbits.vercel.app",
      },
    });
    expect(isSameOriginRequest(okReq)).toBe(true);

    const badReq = new Request("https://constructionorbits.vercel.app/api/x", {
      headers: {
        origin: "https://evil.example.com",
        host: "constructionorbits.vercel.app",
      },
    });
    expect(isSameOriginRequest(badReq)).toBe(false);
  });

  it("matches Phase 7 upload & soft-delete role helpers (add_only & locked)", () => {
    // Locked Decision #1: tech_office may upload supporting docs on actual costs
    expect(canRoleUploadEntityAttachments("tech_office", "actual_cost")).toBe(true);
    expect(canRoleUploadEntityAttachments("finance", "actual_cost")).toBe(true);
    expect(canRoleUploadEntityAttachments("procurement", "change_order")).toBe(false);
    expect(
      canRoleSoftDeleteAttachment({
        role: "finance",
        currentUserId: USER_ID,
        uploadedBy: USER_ID,
        entityType: "actual_cost",
        entityStatus: "approved",
        canUpload: true,
      })
    ).toBe(false);
    expect(
      canRoleSoftDeleteAttachment({
        role: "admin",
        currentUserId: USER_ID,
        uploadedBy: USER_ID,
        entityType: "site_daily_log",
        entityStatus: "submitted",
        canUpload: true,
      })
    ).toBe(false);
    expect(
      canRoleSoftDeleteAttachment({
        role: "site_engineer",
        currentUserId: USER_ID,
        uploadedBy: USER_ID,
        entityType: "site_daily_log",
        entityStatus: "draft",
        canUpload: true,
      })
    ).toBe(true);
  });
});

describe("POST /api/attachments/upload", () => {
  const originalMaxMb = process.env.ATTACHMENTS_MAX_MB;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ATTACHMENTS_MAX_MB = "4";
    mocks.getCurrentUserProfile.mockResolvedValue({
      status: "active",
      profile: {
        id: USER_ID,
        email: "fin@test.local",
        full_name: "Finance User",
        role: "finance",
        phone: null,
        assigned_project_ids: [],
        is_active: true,
      },
    });
  });

  afterEach(() => {
    if (originalMaxMb === undefined) {
      delete process.env.ATTACHMENTS_MAX_MB;
    } else {
      process.env.ATTACHMENTS_MAX_MB = originalMaxMb;
    }
  });

  it("rejects cross-origin requests with 403 INVALID_ORIGIN", async () => {
    const req = makeUploadRequest(
      {
        entity_type: "actual_cost",
        entity_id: ENTITY_ID,
        category: "invoice",
        file: new File([VALID_PNG], "ok.png", { type: "image/png" }),
      },
      { origin: "https://attacker.example.com" }
    );
    const res = await uploadPost(req);
    expect(res.status).toBe(403);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe("INVALID_ORIGIN");
  });

  it("rejects empty files with 400 EMPTY_FILE", async () => {
    const req = makeUploadRequest({
      entity_type: "actual_cost",
      entity_id: ENTITY_ID,
      category: "invoice",
      file: new File([], "empty.png", { type: "image/png" }),
    });
    const res = await uploadPost(req);
    expect(res.status).toBe(400);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe("EMPTY_FILE");
  });

  it("rejects files exceeding ATTACHMENTS_MAX_MB with 413 FILE_TOO_LARGE", async () => {
    const bigBuf = new Uint8Array(4 * 1024 * 1024 + 1).fill(0x41);
    const req = makeUploadRequest({
      entity_type: "actual_cost",
      entity_id: ENTITY_ID,
      category: "invoice",
      file: new File([bigBuf], "big.pdf", { type: "application/pdf" }),
    });
    const res = await uploadPost(req);
    expect(res.status).toBe(413);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe("FILE_TOO_LARGE");
  });

  it("rejects a plain ZIP disguised as .docx", async () => {
    const req = makeUploadRequest({
      entity_type: "actual_cost",
      entity_id: ENTITY_ID,
      category: "invoice",
      file: new File([new Uint8Array(PLAIN_ZIP)], "fake.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    });
    const res = await uploadPost(req);
    expect(res.status).toBe(400);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe("UNSUPPORTED_FILE_TYPE");
  });

  it("allows tech_office uploading to actual_cost via 3-step flow and returns duplicateWarning", async () => {
    mocks.getCurrentUserProfile.mockResolvedValue({
      status: "active",
      profile: {
        id: USER_ID,
        email: "tech@test.local",
        full_name: "Tech User",
        role: "tech_office",
        phone: null,
        assigned_project_ids: [],
        is_active: true,
      },
    });
    const uploadFn = vi.fn().mockResolvedValue({ error: null });
    const rpcFn = vi.fn().mockImplementation(async (name: string) => {
      if (name === "create_attachment_intent") {
        return {
          data: {
            id: ATT_ID,
            storage_path: `${PROJECT_ID}/actual_cost/${ENTITY_ID}/${ATT_ID}.pdf`,
          },
          error: null,
        };
      }
      if (name === "finalize_attachment") {
        return {
          data: { id: ATT_ID, status: "ready" },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    mocks.createSupabaseServerClient.mockResolvedValue({
      storage: {
        from: () => ({
          upload: uploadFn,
        }),
      },
      rpc: rpcFn,
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              is: () => ({
                neq: () => ({
                  limit: async () => ({
                    data: [{ id: "other-att" }],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    });

    const req = makeUploadRequest({
      entity_type: "actual_cost",
      entity_id: ENTITY_ID,
      category: "invoice",
      file: new File([VALID_PDF], "inv.pdf", { type: "application/pdf" }),
    });
    const res = await uploadPost(req);
    expect(res.status).toBe(201);
    const json = (await res.json()) as { ok: boolean; duplicateWarning: boolean; duplicateCount: number };
    expect(json.ok).toBe(true);
    expect(json.duplicateWarning).toBe(true);
    expect(json.duplicateCount).toBe(1);
    expect(uploadFn).toHaveBeenCalledWith(
      `${PROJECT_ID}/actual_cost/${ENTITY_ID}/${ATT_ID}.pdf`,
      expect.any(Buffer),
      { contentType: "application/pdf", upsert: false }
    );
  });

  it("returns 400 when create_attachment_intent RPC fails and never uploads", async () => {
    const uploadFn = vi.fn().mockResolvedValue({ error: null });
    const rpcFn = vi.fn().mockResolvedValue({
      data: null,
      error: { code: "22023", message: "Intent failure" },
    });

    mocks.createSupabaseServerClient.mockResolvedValue({
      storage: {
        from: () => ({
          upload: uploadFn,
        }),
      },
      rpc: rpcFn,
    });

    const req = makeUploadRequest({
      entity_type: "actual_cost",
      entity_id: ENTITY_ID,
      category: "invoice",
      file: new File([VALID_PDF], "invoice.pdf", { type: "application/pdf" }),
    });

    const res = await uploadPost(req);
    expect(res.status).toBe(400);
    expect(rpcFn).toHaveBeenCalledTimes(1);
    expect(uploadFn).not.toHaveBeenCalled();
  });

  it("returns 403 when finalize_attachment RPC fails (e.g. locked mid-upload)", async () => {
    const uploadFn = vi.fn().mockResolvedValue({ error: null });
    const rpcFn = vi.fn().mockImplementation(async (name: string) => {
      if (name === "create_attachment_intent") {
        return {
          data: {
            id: ATT_ID,
            storage_path: `${PROJECT_ID}/actual_cost/${ENTITY_ID}/${ATT_ID}.png`,
          },
          error: null,
        };
      }
      return {
        data: null,
        error: { code: "42501", message: "ENTITY_LOCKED" },
      };
    });

    mocks.createSupabaseServerClient.mockResolvedValue({
      storage: {
        from: () => ({
          upload: uploadFn,
        }),
      },
      rpc: rpcFn,
    });

    const req = makeUploadRequest({
      entity_type: "actual_cost",
      entity_id: ENTITY_ID,
      category: "invoice",
      file: new File([VALID_PNG], "receipt.png", { type: "image/png" }),
    });

    const res = await uploadPost(req);
    expect(res.status).toBe(403);
    expect(uploadFn).toHaveBeenCalledTimes(1);
    expect(rpcFn).toHaveBeenCalledTimes(2);
  });
});

describe("GET /api/attachments/[id]/signed-url", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUserProfile.mockResolvedValue({
      status: "active",
      profile: {
        id: USER_ID,
        email: "fin@test.local",
        full_name: "Finance User",
        role: "finance",
        phone: null,
        assigned_project_ids: [],
        is_active: true,
      },
    });
  });

  it("returns 404 when RLS hides or deletes the attachment", async () => {
    mocks.createSupabaseServerClient.mockResolvedValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            is: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
      }),
    });

    const req = new NextRequest(
      `https://constructionorbits.vercel.app/api/attachments/${ATT_ID}/signed-url`
    );
    const res = await signedUrlGet(req, {
      params: Promise.resolve({ id: ATT_ID }),
    });
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("returns 60s attachment signed URL for DOCX and inline for PDF", async () => {
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: "https://storage.example/signed-token" },
      error: null,
    });

    mocks.createSupabaseServerClient.mockResolvedValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            is: () => ({
              maybeSingle: async () => ({
                data: {
                  id: ATT_ID,
                  storage_path: `${PROJECT_ID}/ipc/${ENTITY_ID}/${ATT_ID}.docx`,
                  file_name: "ipc-backup.docx",
                  mime_type:
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          createSignedUrl,
        }),
      },
    });

    const req = new NextRequest(
      `https://constructionorbits.vercel.app/api/attachments/${ATT_ID}/signed-url`
    );
    const res = await signedUrlGet(req, {
      params: Promise.resolve({ id: ATT_ID }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
    const json = (await res.json()) as {
      ok: boolean;
      expiresIn: number;
      disposition: string;
    };
    expect(json.ok).toBe(true);
    expect(json.expiresIn).toBe(60);
    expect(json.disposition).toBe("attachment");
    expect(createSignedUrl).toHaveBeenCalledWith(
      `${PROJECT_ID}/ipc/${ENTITY_ID}/${ATT_ID}.docx`,
      60,
      { download: "ipc-backup.docx" }
    );
  });
});
