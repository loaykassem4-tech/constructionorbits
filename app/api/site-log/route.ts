import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
} as const;

export async function POST(request: Request) {
  const auth = await requireApiPermission("daily_logs:simulate_webhook");
  if (!auth.ok) {
    return auth.response;
  }

  const webhookUrl = process.env.N8N_SITE_LOG_WEBHOOK;
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET;

  if (!webhookUrl || !webhookSecret) {
    return NextResponse.json(
      { error: "خدمة استقبال يوميات الموقع غير مهيأة حالياً على الخادم." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "صيغة البيانات المرسلة غير صالحة." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const payload = body as Record<string, unknown>;
  const projectName =
    typeof payload?.project_name === "string"
      ? payload.project_name.trim()
      : "";
  const senderPhone =
    typeof payload?.sender_phone === "string"
      ? payload.sender_phone.trim()
      : "";
  const rawMessage =
    typeof payload?.message_text === "string"
      ? payload.message_text.trim()
      : "";

  if (!projectName || !senderPhone || !rawMessage) {
    return NextResponse.json(
      { error: "جميع الحقول مطلوبة: اسم المشروع، رقم الجوال، ونص اليومية." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const messageText = rawMessage.startsWith("[تجريبي]")
    ? rawMessage
    : `[تجريبي] ${rawMessage}`;

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-secret": webhookSecret,
      },
      body: JSON.stringify({
        project_name: projectName,
        sender_phone: senderPhone,
        message_text: messageText,
      }),
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });

    if (!response.ok) {
      return NextResponse.json(
        {
          error:
            "تعذر تسليم اليومية التجريبية إلى محرك المعالجة. يرجى المحاولة لاحقاً.",
        },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        message:
          "تم إرسال اليومية التجريبية بنجاح. قد تستغرق المعالجة لحظات قبل ظهور السجل في قاعدة البيانات.",
      },
      { status: 202, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    return NextResponse.json(
      {
        error: isTimeout
          ? "انتهت مهلة الاتصال بخدمة المعالجة. يرجى التحقق لاحقاً."
          : "حدث خطأ أثناء الاتصال بخدمة معالجة اليوميات.",
      },
      { status: isTimeout ? 504 : 502, headers: NO_STORE_HEADERS }
    );
  }
}
