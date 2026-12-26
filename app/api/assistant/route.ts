import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

export async function POST(request: Request) {
  // Enforce RBAC permission (only admin, pm, tech_office allowed; returns 401/403 JSON)
  const auth = await requireApiPermission("assistant:use");
  if (!auth.ok) {
    return auth.response;
  }

  const webhookUrl = process.env.N8N_READ_AGENT_WEBHOOK?.trim();
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET?.trim();

  if (!webhookUrl) {
    return NextResponse.json(
      {
        configured: false,
        error:
          "المساعد الذكي غير مفعّل حالياً؛ سيتم ربطه في المرحلة 1، الخطوة 2.",
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  if (!webhookSecret) {
    return NextResponse.json(
      { error: "إعدادات الأمان للمساعد الذكي غير مكتملة على الخادم." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "صيغة الطلب غير صالحة." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const question =
    typeof (body as Record<string, unknown>)?.question === "string"
      ? ((body as Record<string, unknown>).question as string).trim()
      : "";

  if (!question) {
    return NextResponse.json(
      { error: "يرجى كتابة سؤالك قبل الإرسال." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (question.length > 2000) {
    return NextResponse.json(
      { error: "السؤال طويل جداً. يرجى اختصاره والمحاولة مرة أخرى." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    // Query operational context strictly using the caller's own RLS-enforced Supabase session
    // (NEVER using the secret / service-role key).
    const supabase = await createSupabaseServerClient();
    const { data: recentLogs } = await supabase
      .from("site_daily_logs")
      .select("id, project_id, log_date, labor_count, status, notes")
      .order("log_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(10);

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-secret": webhookSecret,
      },
      body: JSON.stringify({
        question,
        caller: {
          user_id: auth.profile.id,
          role: auth.profile.role,
        },
        rls_recent_logs: recentLogs ?? [],
      }),
      signal: AbortSignal.timeout(60_000),
      cache: "no-store",
    });

    if (!response.ok) {
      return NextResponse.json(
        {
          error:
            "تعذر الحصول على إجابة من المساعد الذكي حالياً. يرجى المحاولة لاحقاً.",
        },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return NextResponse.json(
        { error: "تم استلام استجابة غير متوقعة من المساعد الذكي." },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    const answer =
      data &&
      typeof data === "object" &&
      typeof (data as Record<string, unknown>).answer === "string"
        ? ((data as Record<string, unknown>).answer as string).trim()
        : "";

    if (!answer) {
      return NextResponse.json(
        { error: "تم استلام استجابة غير مكتملة من المساعد الذكي." },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json({ answer }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    return NextResponse.json(
      {
        error: isTimeout
          ? "انتهت مهلة انتظار المساعد الذكي (60 ثانية). يرجى المحاولة مرة أخرى."
          : "حدث خطأ أثناء الاتصال بالمساعد الذكي. يرجى المحاولة لاحقاً.",
      },
      { status: isTimeout ? 504 : 502, headers: NO_STORE_HEADERS }
    );
  }
}
