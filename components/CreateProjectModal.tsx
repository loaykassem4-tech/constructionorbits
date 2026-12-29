"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Loader2,
  Plus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  createProjectWithClientAction,
  type CreateProjectClientMode,
} from "@/app/(dashboard)/projects/actions";
import { useLanguage } from "@/components/LanguageProvider";
import { formatSAR } from "@/lib/format";
import { parseNonNegativeNumber } from "@/lib/number-input";
import type { ClientOption, ParentProjectOption } from "@/lib/types";

interface CreatedNotice {
  message: string;
  projectId?: string;
}

export function CreateProjectModal({
  clients,
  parentProjects = [],
  defaultParentProjectId = null,
  triggerLabel,
}: {
  clients: ClientOption[];
  parentProjects?: ParentProjectOption[];
  defaultParentProjectId?: string | null;
  triggerLabel?: string;
}) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const resolvedTriggerLabel =
    triggerLabel ?? (isEn ? "New Project" : "مشروع جديد");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdNotice, setCreatedNotice] = useState<CreatedNotice | null>(
    null
  );

  // Project fields
  const [projectCode, setProjectCode] = useState("");
  const [projectName, setProjectName] = useState("");
  const [location, setLocation] = useState("");
  const [status, setStatus] = useState("active");
  const [baselineStartDate, setBaselineStartDate] = useState("");
  const [baselineEndDate, setBaselineEndDate] = useState("");
  const [advancePayment, setAdvancePayment] = useState("0");
  const [parentProjectId, setParentProjectId] = useState(
    defaultParentProjectId ?? ""
  );

  // Client fields (XOR)
  const defaultMode: CreateProjectClientMode =
    clients.length > 0 ? "existing" : "new";
  const [clientMode, setClientMode] =
    useState<CreateProjectClientMode>(defaultMode);
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [clientName, setClientName] = useState("");
  const [vatNumber, setVatNumber] = useState("");
  const [commercialReg, setCommercialReg] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [clientAddress, setClientAddress] = useState("");

  const resetForm = () => {
    setProjectCode("");
    setProjectName("");
    setLocation("");
    setStatus("active");
    setBaselineStartDate("");
    setBaselineEndDate("");
    setAdvancePayment("0");
    setParentProjectId(defaultParentProjectId ?? "");
    setClientMode(clients.length > 0 ? "existing" : "new");
    setClientId(clients[0]?.id ?? "");
    setClientName("");
    setVatNumber("");
    setCommercialReg("");
    setClientPhone("");
    setClientEmail("");
    setClientAddress("");
    setError(null);
  };

  const openModal = () => {
    resetForm();
    setOpen(true);
  };

  const closeModal = () => {
    if (isPending) return;
    setOpen(false);
    setError(null);
  };

  const handleModeSwitch = (nextMode: CreateProjectClientMode) => {
    if (isPending) return;
    setClientMode(nextMode);
    setError(null);
    if (nextMode === "existing") {
      setClientName("");
      setVatNumber("");
      setCommercialReg("");
      setClientPhone("");
      setClientEmail("");
      setClientAddress("");
      if (!clientId && clients[0]?.id) {
        setClientId(clients[0].id);
      }
    } else {
      setClientId("");
    }
  };

  const parsedAdvancePreview = parseNonNegativeNumber(advancePayment, {
    fieldLabel: "الدفعة المقدمة",
    allowEmptyAsZero: true,
  });

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isPending) return;
    setError(null);

    if (!projectCode.trim()) {
      setError("يرجى إدخال كود المشروع.");
      return;
    }
    if (!projectName.trim()) {
      setError("يرجى إدخال اسم المشروع.");
      return;
    }
    if (
      baselineStartDate &&
      baselineEndDate &&
      baselineEndDate < baselineStartDate
    ) {
      setError(
        "تاريخ النهاية الأساسي يجب أن يكون بعد أو مساوياً لتاريخ البداية."
      );
      return;
    }

    const advanceCheck = parseNonNegativeNumber(advancePayment, {
      fieldLabel: "الدفعة المقدمة",
      allowEmptyAsZero: true,
    });
    if (!advanceCheck.ok) {
      setError(advanceCheck.error);
      return;
    }

    if (clientMode === "existing" && !clientId) {
      setError("يرجى اختيار عميل حالي أو التبديل إلى إنشاء عميل جديد.");
      return;
    }
    if (clientMode === "new" && !clientName.trim()) {
      setError("يرجى إدخال اسم العميل الجديد.");
      return;
    }

    startTransition(async () => {
      try {
        const res = await createProjectWithClientAction({
          project_code: projectCode.trim(),
          project_name: projectName.trim(),
          location: location.trim() || null,
          baseline_start_date: baselineStartDate || null,
          baseline_end_date: baselineEndDate || null,
          status,
          advance_payment_amount: advanceCheck.value,
          client_mode: clientMode,
          client_id: clientMode === "existing" ? clientId : null,
          client_name: clientMode === "new" ? clientName.trim() : null,
          vat_number: clientMode === "new" ? vatNumber.trim() || null : null,
          commercial_reg:
            clientMode === "new" ? commercialReg.trim() || null : null,
          client_phone:
            clientMode === "new" ? clientPhone.trim() || null : null,
          client_email:
            clientMode === "new" ? clientEmail.trim() || null : null,
          client_address:
            clientMode === "new" ? clientAddress.trim() || null : null,
          parent_project_id: parentProjectId.trim() || null,
        });

        if (!res.ok) {
          setError(res.message);
          return;
        }

        setOpen(false);
        setCreatedNotice({
          message: res.message,
          projectId: res.projectId,
        });
        router.refresh();
      } catch {
        setError("تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
      }
    });
  };

  return (
    <>
      <div className="flex flex-col items-end gap-2">
        <button
          type="button"
          onClick={openModal}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-sky-800"
        >
          <Plus className="h-4 w-4" />
          <span>{resolvedTriggerLabel}</span>
        </button>

        {createdNotice ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{createdNotice.message}</span>
            {createdNotice.projectId ? (
              <Link
                href={`/projects/${createdNotice.projectId}`}
                className="inline-flex items-center gap-1 font-semibold text-emerald-800 underline underline-offset-2 hover:text-emerald-950"
              >
                <span>فتح المشروع</span>
                <ArrowLeft className="h-3.5 w-3.5" />
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => setCreatedNotice(null)}
              className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
              aria-label="إغلاق الإشعار"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
      </div>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-project-modal-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={closeModal}
            aria-hidden="true"
          />

          <div className="relative z-10 max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200/80">
                  <Building2 className="h-5 w-5" />
                </div>
                <div>
                  <h2
                    id="create-project-modal-title"
                    className="text-base font-bold text-slate-900"
                  >
                    {isEn ? "Create New Project" : "إنشاء مشروع جديد"}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {isEn
                      ? "Enter project details, advance payment cap, and link to an existing or new client."
                      : "أدخل بيانات المشروع وسقف الدفعة المقدمة واربطه بعميل حالي أو عميل جديد في خطوة واحدة."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={isPending}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
                aria-label={isEn ? "Close" : "إغلاق"}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-5" noValidate>
              {error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              ) : null}

              {/* Section 1: Project Details */}
              <div className="space-y-3.5">
                <h3 className="text-xs font-bold tracking-wide text-slate-700">
                  بيانات المشروع
                </h3>

                {parentProjects.length > 0 ? (
                  <div>
                    <label
                      htmlFor="create-project-parent"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      المشروع الرئيسي (اختياري — لإنشاء مشروع فرعي)
                    </label>
                    <select
                      id="create-project-parent"
                      disabled={isPending}
                      value={parentProjectId}
                      onChange={(e) => setParentProjectId(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                    >
                      <option value="">
                        — مشروع رئيسي مستقل (بدون أب) —
                      </option>
                      {parentProjects.map((parent) => (
                        <option key={parent.id} value={parent.id}>
                          {parent.name} ({parent.project_code})
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-slate-500">
                      مسموح بمستوى فرعي واحد فقط؛ المشاريع الفرعية لا تظهر ضمن
                      قائمة المشاريع الرئيسية.
                    </p>
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="create-project-code"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      كود المشروع <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="create-project-code"
                      type="text"
                      required
                      disabled={isPending}
                      value={projectCode}
                      onChange={(e) => setProjectCode(e.target.value)}
                      placeholder="مثال: PRJ-2026-01"
                      dir="ltr"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="create-project-status"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      حالة المشروع
                    </label>
                    <select
                      id="create-project-status"
                      disabled={isPending}
                      value={status}
                      onChange={(e) => setStatus(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                    >
                      <option value="active">نشط</option>
                      <option value="planning">قيد التخطيط</option>
                      <option value="on_hold">معلّق</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="create-project-name"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    اسم المشروع <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="create-project-name"
                    type="text"
                    required
                    disabled={isPending}
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="مثال: أعمال الإلكتروميكانيك — برج الرياض التجاري"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="create-project-location"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      الموقع
                    </label>
                    <input
                      id="create-project-location"
                      type="text"
                      disabled={isPending}
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="الرياض، جدة..."
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="create-project-start"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      تاريخ البداية الأساسي
                    </label>
                    <input
                      id="create-project-start"
                      type="date"
                      disabled={isPending}
                      value={baselineStartDate}
                      onChange={(e) => setBaselineStartDate(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="create-project-end"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      تاريخ النهاية الأساسي
                    </label>
                    <input
                      id="create-project-end"
                      type="date"
                      disabled={isPending}
                      value={baselineEndDate}
                      onChange={(e) => setBaselineEndDate(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="create-project-advance"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    الدفعة المقدمة (ريال سعودي)
                  </label>
                  <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                    <input
                      id="create-project-advance"
                      type="text"
                      inputMode="decimal"
                      disabled={isPending}
                      value={advancePayment}
                      onChange={(e) => setAdvancePayment(e.target.value)}
                      placeholder="0.00"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50 sm:max-w-xs"
                    />
                    <span
                      className={`text-xs font-medium tabular-nums ${
                        parsedAdvancePreview.ok
                          ? "text-slate-500"
                          : "text-red-600"
                      }`}
                    >
                      {parsedAdvancePreview.ok
                        ? `القيمة المعتمدة: ${formatSAR(parsedAdvancePreview.value)}`
                        : parsedAdvancePreview.error}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    يُستخدم هذا المبلغ كسقف أعلى لاسترداد الدفعة المقدمة في
                    المستخلصات (يقبل الأرقام العربية ٠-٩ أو الإنجليزية 0-9).
                  </p>
                </div>
              </div>

              {/* Section 2: Client (XOR Toggle) */}
              <div className="space-y-3.5 border-t border-slate-100 pt-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <h3 className="text-xs font-bold tracking-wide text-slate-700">
                    بيانات العميل <span className="text-red-600">*</span>
                  </h3>
                  <div
                    role="tablist"
                    aria-label="نوع اختيار العميل"
                    className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={clientMode === "existing"}
                      disabled={isPending || clients.length === 0}
                      onClick={() => handleModeSwitch("existing")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        clientMode === "existing"
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <Users className="h-3.5 w-3.5" />
                      <span>عميل حالي</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={clientMode === "new"}
                      disabled={isPending}
                      onClick={() => handleModeSwitch("new")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        clientMode === "new"
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>عميل جديد</span>
                    </button>
                  </div>
                </div>

                {clientMode === "existing" ? (
                  <div>
                    <label
                      htmlFor="create-project-existing-client"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      اختر العميل <span className="text-red-600">*</span>
                    </label>
                    <select
                      id="create-project-existing-client"
                      disabled={isPending}
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                    >
                      <option value="">اختر العميل...</option>
                      {clients.map((client) => {
                        const meta = [
                          client.vat_number
                            ? `ضريبي: ${client.vat_number}`
                            : null,
                          client.commercial_reg
                            ? `س.ت: ${client.commercial_reg}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" • ");
                        return (
                          <option key={client.id} value={client.id}>
                            {client.name}
                            {meta ? ` (${meta})` : ""}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
                    {clients.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        لا يوجد عملاء مسجلون حالياً؛ أدخل بيانات العميل الجديد
                        أدناه.
                      </p>
                    ) : null}

                    <div>
                      <label
                        htmlFor="create-client-name"
                        className="mb-1.5 block text-xs font-semibold text-slate-700"
                      >
                        اسم العميل <span className="text-red-600">*</span>
                      </label>
                      <input
                        id="create-client-name"
                        type="text"
                        required
                        disabled={isPending}
                        value={clientName}
                        onChange={(e) => setClientName(e.target.value)}
                        placeholder="مثال: شركة التطوير العقاري المحدودة"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="create-client-vat"
                          className="mb-1.5 block text-xs font-semibold text-slate-700"
                        >
                          الرقم الضريبي (اختياري)
                        </label>
                        <input
                          id="create-client-vat"
                          type="text"
                          disabled={isPending}
                          value={vatNumber}
                          onChange={(e) => setVatNumber(e.target.value)}
                          placeholder="300XXXXXXXXXXX3"
                          dir="ltr"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="create-client-cr"
                          className="mb-1.5 block text-xs font-semibold text-slate-700"
                        >
                          السجل التجاري (اختياري)
                        </label>
                        <input
                          id="create-client-cr"
                          type="text"
                          disabled={isPending}
                          value={commercialReg}
                          onChange={(e) => setCommercialReg(e.target.value)}
                          placeholder="1010XXXXXX"
                          dir="ltr"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="create-client-phone"
                          className="mb-1.5 block text-xs font-semibold text-slate-700"
                        >
                          رقم الهاتف (اختياري)
                        </label>
                        <input
                          id="create-client-phone"
                          type="tel"
                          disabled={isPending}
                          value={clientPhone}
                          onChange={(e) => setClientPhone(e.target.value)}
                          placeholder="+966 5X XXX XXXX"
                          dir="ltr"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="create-client-email"
                          className="mb-1.5 block text-xs font-semibold text-slate-700"
                        >
                          البريد الإلكتروني (اختياري)
                        </label>
                        <input
                          id="create-client-email"
                          type="email"
                          disabled={isPending}
                          value={clientEmail}
                          onChange={(e) => setClientEmail(e.target.value)}
                          placeholder="client@company.sa"
                          dir="ltr"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="create-client-address"
                        className="mb-1.5 block text-xs font-semibold text-slate-700"
                      >
                        العنوان (اختياري)
                      </label>
                      <input
                        id="create-client-address"
                        type="text"
                        disabled={isPending}
                        value={clientAddress}
                        onChange={(e) => setClientAddress(e.target.value)}
                        placeholder="الرياض، المملكة العربية السعودية"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15 disabled:bg-slate-50"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={isPending}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {isEn ? "Cancel" : "إلغاء"}
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-2 rounded-xl bg-sky-700 px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isPending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{isEn ? "Saving..." : "جاري الحفظ..."}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      <span>{isEn ? "Save Project" : "حفظ المشروع"}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
