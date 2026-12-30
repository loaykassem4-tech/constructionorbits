import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/attachments";
import { requireApiPermission } from "@/lib/auth";

export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title_ar: { type: "STRING" },
    title_en: { type: "STRING" },
    content_ar: { type: "STRING" },
    content_en: { type: "STRING" },
  },
  required: ["title_ar", "title_en", "content_ar", "content_en"],
} as const;

/**
 * Optional server-side Gemini AI draft assistant for Pre-Construction Method Statements.
 * Security & privacy guarantees:
 * - Role-checked (`precon:write` -> admin, pm, tech_office ONLY).
 * - Sends ONLY non-financial scope/project metadata (ZERO cost/SAR/pricing/competitor fields).
 * - Output is ALWAYS labelled DRAFT and requires explicit human approval via RPC.
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiPermission("precon:write");
  if (!auth.ok) {
    return auth.response;
  }

  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { ok: false, code: "INVALID_ORIGIN", message: "مصدر الطلب غير مسموح به." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object") {
      return NextResponse.json(
        { ok: false, code: "INVALID_REQUEST", message: "صيغة الطلب غير صالحة." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, code: "INVALID_REQUEST", message: "تعذر قراءة بيانات الطلب." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Strictly allowlist non-financial metadata ONLY
  const trade = typeof body.trade === "string" ? body.trade.trim().slice(0, 120) : "";
  const projectName =
    typeof body.project_name === "string" ? body.project_name.trim().slice(0, 200) : "";
  const location =
    typeof body.location === "string" ? body.location.trim().slice(0, 200) : "";
  const finishTier =
    typeof body.finish_tier === "string" ? body.finish_tier.trim().slice(0, 40) : "standard";
  const scope = Array.isArray(body.scope_checklist)
    ? body.scope_checklist.filter((s): s is string => typeof s === "string").slice(0, 12)
    : [];

  if (!trade) {
    return NextResponse.json(
      { ok: false, code: "MISSING_TRADE", message: "يرجى تحديد التخصص/البند أولاً." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        code: "AI_NOT_CONFIGURED",
        message: "خدمة المسودة الذكية غير مهيأة حالياً على الخادم (GEMINI_API_KEY).",
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const model = process.env.GEMINI_STUDIO_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const systemInstruction = [
    "You are a senior construction technical office engineer drafting a Method Statement (طريقة تنفيذ الأعمال) for a building project in Saudi Arabia.",
    "Return strictly valid JSON matching the schema with Arabic and English draft text.",
    "Include: Scope, Preparation, Execution Sequence, Quality Control (QA/QC), and Health & Safety (HSE).",
    "Do NOT invent any prices, budgets, durations, or contractual figures.",
  ].join("\n");

  const userPrompt = [
    `Trade / Work Package: ${trade}`,
    projectName ? `Project Name: ${projectName}` : "",
    location ? `Location: ${location}` : "",
    `Finish Tier (descriptive): ${finishTier}`,
    scope.length > 0 ? `Scope Checklist: ${scope.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45_000);
    let geminiRes: Response;
    try {
      geminiRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
            responseSchema: RESPONSE_SCHEMA,
          },
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!geminiRes.ok) {
      return NextResponse.json(
        {
          ok: false,
          code: "AI_REQUEST_FAILED",
          message: "تعذر توليد المسودة الذكية حالياً.",
        },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    const envelope = (await geminiRes.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = envelope?.candidates?.[0]?.content?.parts
      ?.map((p) => (typeof p.text === "string" ? p.text : ""))
      .join("")
      .trim();

    if (!text) {
      return NextResponse.json(
        { ok: false, code: "AI_EMPTY", message: "لم تُرجع الخدمة أي نص." },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    const draft = JSON.parse(text) as {
      title_ar?: string;
      title_en?: string;
      content_ar?: string;
      content_en?: string;
    };

    return NextResponse.json(
      {
        ok: true,
        is_ai_draft: true,
        status: "draft",
        draft: {
          titleAr: draft.title_ar?.trim() || trade,
          titleEn: draft.title_en?.trim() || trade,
          contentAr: draft.content_ar?.trim() || "",
          contentEn: draft.content_en?.trim() || "",
        },
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { ok: false, code: "AI_ERROR", message: "حدث خطأ أثناء توليد المسودة الذكية." },
      { status: 502, headers: NO_STORE_HEADERS }
    );
  }
}
