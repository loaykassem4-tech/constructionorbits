import type { Locale } from "@/lib/i18n";
import type { UserRole } from "@/lib/permissions";

export const MAX_ASSISTANT_QUESTION_LENGTH = 2000;

export const COPILOT_QUICK_PROMPTS: Record<
  "executive" | "finance" | "tech_office",
  Record<Locale, readonly string[]>
> = {
  executive: {
    ar: [
      "لخّص مؤشرات EVM والربحية والمخاطر لكل مشروع",
      "ما هو أثر صدمة +10% مواد و-20% إنتاجية (What-If)؟",
      "ما ذروة العجز النقدي المتوقع (تأخير 60 يوماً) وأرصدة العُهَد؟",
      "ما أهم الأنشطة الحرجة والمتأخرة في الجدول الزمني؟",
    ],
    en: [
      "Summarize EVM KPIs, margin, and risks across projects",
      "What is the +10% material / -20% productivity What-If impact?",
      "What is the peak 60-day cashflow deficit and custody balance?",
      "List the top critical and delayed schedule activities",
    ],
  },
  finance: {
    ar: [
      "لخّص حالة المستخلصات (IPCs) والمبالغ المستحقة للتحصيل",
      "ما ذروة العجز النقدي المتوقع والسيولة الاحتياطية المطلوبة؟",
      "ما كشوف الرواتب المعتمدة غير المدفوعة والتكاليف غير المحمّلة؟",
      "اعرض أرصدة العُهَد وأي عهدة ذات رصيد سالب",
    ],
    en: [
      "Summarize IPC statuses and receivable amounts",
      "What is the peak cashflow deficit and required safety buffer?",
      "List approved unpaid payroll sheets and unallocated staff costs",
      "Show custody holder balances and any negative balances",
    ],
  },
  tech_office: {
    ar: [
      "اعرض بنود جدول الكميات الخاسرة أو غير المسعّرة أو المتجاوزة",
      "ما أهم الأنشطة الحرجة وشبه الحرجة في جدول Primavera P6؟",
      "ما مواد Long-Lead المعرّضة للتأخير أو المتأخرة؟",
      "ما أثر صدمة +10% مواد و-20% إنتاجية على الهامش الإجمالي؟",
    ],
    en: [
      "List loss-making, unbudgeted, or overrun BOQ items",
      "Show critical and near-critical Primavera P6 activities",
      "Which long-lead procurement items are at risk or overdue?",
      "What is the +10% material / -20% productivity What-If margin impact?",
    ],
  },
};

export function getCopilotQuickPrompts(
  role: UserRole,
  locale: Locale,
  canUseAssistant: boolean
): readonly string[] {
  if (!canUseAssistant) return [];
  if (role === "admin" || role === "pm") {
    return COPILOT_QUICK_PROMPTS.executive[locale];
  }
  if (role === "finance") {
    return COPILOT_QUICK_PROMPTS.finance[locale];
  }
  if (role === "tech_office") {
    return COPILOT_QUICK_PROMPTS.tech_office[locale];
  }
  return [];
}

export const COPILOT_COPY = {
  title: {
    ar: "مساعد Construction Orbits",
    en: "Construction Orbits Copilot",
  },
  badge: {
    ar: "المساعد التنفيذي",
    en: "Executive Copilot",
  },
  subtitle: {
    ar: "قراءة فقط • ضمن صلاحياتك الحالية",
    en: "Read-only • Scoped to your role",
  },
  newChat: {
    ar: "محادثة جديدة",
    en: "New chat",
  },
  closeLabel: {
    ar: "إغلاق نافذة المساعد",
    en: "Close Copilot panel",
  },
  openFabLabel: {
    ar: "فتح مساعد Construction Orbits",
    en: "Open Construction Orbits Copilot",
  },
  closeFabLabel: {
    ar: "إغلاق مساعد Construction Orbits",
    en: "Close Construction Orbits Copilot",
  },
  unconfiguredTitle: {
    ar: "المساعد التنفيذي قيد التجهيز",
    en: "Copilot is not configured yet",
  },
  unconfiguredDesc: {
    ar: "لم يتم تفعيل رابط المساعد على الخادم بعد.",
    en: "The assistant webhook URL is not enabled on the server yet.",
  },
  emptyHeading: {
    ar: "كيف يمكنني مساعدتك اليوم؟",
    en: "How can I help you today?",
  },
  emptyDesc: {
    ar: "اطرح سؤالك حول مؤشرات المشروع، التحليلات المالية أو الجدول الزمني ضمن نطاق صلاحياتك.",
    en: "Ask about project KPIs, financial summaries, or schedule risks within your permissions.",
  },
  quickPromptsLabel: {
    ar: "أسئلة سريعة",
    en: "Quick prompts",
  },
  thinking: {
    ar: "جارٍ تحليل البيانات وصياغة الإجابة...",
    en: "Analyzing data and drafting response...",
  },
  placeholder: {
    ar: "اكتب سؤالك هنا...",
    en: "Type your question here...",
  },
  placeholderDisabled: {
    ar: "المساعد غير مفعّل حالياً",
    en: "Copilot is currently disabled",
  },
  sendLabel: {
    ar: "إرسال السؤال",
    en: "Send question",
  },
  sendText: {
    ar: "إرسال",
    en: "Send",
  },
  retry: {
    ar: "إعادة المحاولة",
    en: "Retry",
  },
  errForbidden: {
    ar: "لا تملك صلاحية استخدام المساعد التنفيذي.",
    en: "You do not have permission to use the Copilot.",
  },
  errTooLong: {
    ar: `السؤال طويل جداً (الحد الأقصى ${MAX_ASSISTANT_QUESTION_LENGTH} حرفاً).`,
    en: `Question is too long (max ${MAX_ASSISTANT_QUESTION_LENGTH} characters).`,
  },
  errGeneric: {
    ar: "تعذر الحصول على إجابة من المساعد الذكي. يرجى المحاولة مرة أخرى.",
    en: "Unable to get a response from the Copilot. Please try again.",
  },
  errUnexpected: {
    ar: "تم استلام استجابة غير متوقعة من المساعد الذكي.",
    en: "Received an unexpected response from the Copilot.",
  },
  errNetwork: {
    ar: "تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.",
    en: "Could not reach the server. Please try again.",
  },
  whatsappLabel: {
    ar: "مساعدة أو رفع يومية عبر واتساب",
    en: "Help or submit daily log via WhatsApp",
  },
  langToggleLabel: {
    ar: "EN",
    en: "AR",
  },
} as const;
