import { NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth";

export async function POST(request: Request) {
  const unauthorized = authorizeApiRequest(request);
  if (unauthorized) {
    return unauthorized;
  }

  const webhookUrl = process.env.N8N_READ_AGENT_WEBHOOK?.trim();
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET?.trim();

  if (!webhookUrl) {
    return NextResponse.json(
      {
        configured: false,
        error: "المساعد الذكي غير مفعّل حالياً؛ سيتم ربطه في المرحلة 1، الخطوة 2.",
      },
      { status: 503 }
    );
  }

  if (!webhookSecret) {
    return NextResponse.json(
      { error: "إعدادات الأمان للمساعد الذكي غير مكتملة على الخادم." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "صيغة الطلب غير صالحة." },
      { status: 400 }
    );
  }

  const question =
    typeof (body as Record<string, unknown>)?.question === "string"
      ? ((body as Record<string, unknown>).question as string).trim()
      : "";

  if (!question) {
    return NextResponse.json(
      { error: "يرجى كتابة سؤالك قبل الإرسال." },
      { status: 400 }
    );
  }

  if (question.length > 2000) {
    return NextResponse.json(
      { error: "السؤال طويل جداً. يرجى اختصاره والمحاولة مرة أخرى." },
      { status: 400 }
    );
  }

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-secret": webhookSecret,
      },
      body: JSON.stringify({ question }),
      signal: AbortSignal.timeout(60_000),
      cache: "no-store",
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: "تعذر الحصول على إجابة من المساعد الذكي حالياً. يرجى المحاولة لاحقاً." },
        { status: 502 }
      );
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return NextResponse.json(
        { error: "تم استلام استجابة غير متوقعة من المساعد الذكي." },
        { status: 502 }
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
        { status: 502 }
      );
    }

    return NextResponse.json({ answer });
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
      { status: isTimeout ? 504 : 502 }
    );
  }
}
