"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileImage,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  Paperclip,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useLanguage } from "@/components/LanguageProvider";
import { LocalizedFileInput } from "@/components/LocalizedFileInput";
import {
  ATTACHMENT_CATEGORY_BADGE_CLASSES,
  ATTACHMENT_CATEGORY_LABELS_AR,
  DEFAULT_ATTACHMENTS_MAX_MB,
  canRoleSoftDeleteAttachment,
  formatAttachmentSize,
  getAttachmentLockMode,
  getCategoriesForEntity,
  isHeicFile,
  isImageMime,
  type AttachmentCategory,
  type AttachmentEntityType,
  type AttachmentRecord,
} from "@/lib/attachment-types";
import { formatRiyadhDate } from "@/lib/format";
import type { UserRole } from "@/lib/permissions";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const MAX_UPLOAD_BYTES = DEFAULT_ATTACHMENTS_MAX_MB * 1024 * 1024;
const COMPRESS_TRIGGER_BYTES = 2.8 * 1024 * 1024;
const TARGET_COMPRESSED_BYTES = 3.8 * 1024 * 1024;

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("تعذر قراءة الصورة."));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Compresses large mobile images client-side using HTMLCanvasElement so uploads
 * stay safely within the 4 MB Vercel Serverless request limit.
 */
async function compressImageIfNeeded(
  file: File
): Promise<{ file: File; compressed: boolean; originalSize: number }> {
  const originalSize = file.size;
  if (!isImageMime(file.type) || file.size <= COMPRESS_TRIGGER_BYTES) {
    return { file, compressed: false, originalSize };
  }

  const img = await loadImageElement(file);
  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 1920, quality: 0.82 },
    { maxDim: 1600, quality: 0.72 },
    { maxDim: 1280, quality: 0.6 },
  ];

  for (const attempt of attempts) {
    const scale = Math.min(
      1,
      attempt.maxDim / Math.max(img.width || 1, img.height || 1)
    );
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      break;
    }

    ctx.drawImage(img, 0, 0, width, height);
    const blob = await canvasToBlob(canvas, "image/jpeg", attempt.quality);
    if (blob && blob.size > 0 && blob.size <= TARGET_COMPRESSED_BYTES) {
      const baseName = file.name.replace(/\.[^.]+$/, "") || "photo";
      const compressedFile = new File([blob], `${baseName}.jpg`, {
        type: "image/jpeg",
        lastModified: Date.now(),
      });
      return { file: compressedFile, compressed: true, originalSize };
    }
  }

  return { file, compressed: false, originalSize };
}

function getFileIcon(mimeType: string) {
  if (isImageMime(mimeType)) {
    return <FileImage className="h-4 w-4 shrink-0 text-emerald-700" />;
  }
  if (mimeType.includes("spreadsheetml")) {
    return <FileSpreadsheet className="h-4 w-4 shrink-0 text-green-700" />;
  }
  return <FileText className="h-4 w-4 shrink-0 text-sky-700" />;
}

export interface EntityAttachmentsPanelProps {
  entityType: AttachmentEntityType;
  entityId: string;
  entityStatus?: string | null;
  commentsClosed?: boolean;
  enableCameraCapture?: boolean;
  defaultCategory: AttachmentCategory;
  currentUserId: string;
  userRole: UserRole;
  canUpload: boolean;
  title?: string;
}

export function EntityAttachmentsPanel({
  entityType,
  entityId,
  entityStatus = null,
  commentsClosed = false,
  enableCameraCapture = false,
  defaultCategory,
  currentUserId,
  userRole,
  canUpload,
  title,
}: EntityAttachmentsPanelProps) {
  const { locale, isRtl } = useLanguage();
  const resolvedTitle =
    title ?? (locale === "en" ? "Attachments & Evidence" : "المرفقات والأدلة");
  const allowedCategories = getCategoriesForEntity(entityType, userRole);
  const initialCategory = allowedCategories.includes(defaultCategory)
    ? defaultCategory
    : allowedCategories[0];
  const lockMode = getAttachmentLockMode(entityType, entityStatus, {
    commentsClosed,
  });
  const canAddNow = canUpload && lockMode !== "locked";

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadingRef = useRef(false);

  const [items, setItems] = useState<AttachmentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [category, setCategory] = useState<AttachmentCategory>(initialCategory);
  const [notes, setNotes] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [supersedesTarget, setSupersedesTarget] =
    useState<AttachmentRecord | null>(null);
  const [uploading, setUploading] = useState(false);

  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState("");

  const [feedback, setFeedback] = useState<{
    tone: "success" | "error" | "warning";
    message: string;
  } | null>(null);

  const [preview, setPreview] = useState<{
    url: string;
    fileName: string;
  } | null>(null);

  const fetchAttachments = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase
        .from("attachments")
        .select(
          "id, project_id, entity_type, entity_id, category, storage_path, file_name, mime_type, file_size_bytes, sha256, notes, uploaded_by, created_at, deleted_at, deleted_by, status, version, supersedes_id, delete_reason"
        )
        .eq("entity_type", entityType)
        .eq("entity_id", entityId)
        .eq("status", "ready")
        .is("deleted_at", null)
        .order("created_at", { ascending: false });

      if (error) {
        setLoadError("تعذر تحميل المرفقات حالياً. تأكد من الصلاحيات وحاول مجدداً.");
        setItems([]);
      } else {
        setItems((data ?? []) as AttachmentRecord[]);
      }
    } catch {
      setLoadError("حدث خطأ أثناء الاتصال بالخادم لتحميل المرفقات.");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId]);

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const supabase = createSupabaseBrowserClient();
        const { data, error } = await supabase
          .from("attachments")
          .select(
            "id, project_id, entity_type, entity_id, category, storage_path, file_name, mime_type, file_size_bytes, sha256, notes, uploaded_by, created_at, deleted_at, deleted_by, status, version, supersedes_id, delete_reason"
          )
          .eq("entity_type", entityType)
          .eq("entity_id", entityId)
          .eq("status", "ready")
          .is("deleted_at", null)
          .order("created_at", { ascending: false });

        if (!active) return;

        if (error) {
          setLoadError("تعذر تحميل المرفقات حالياً. تأكد من الصلاحيات وحاول مجدداً.");
          setItems([]);
        } else {
          setLoadError(null);
          setItems((data ?? []) as AttachmentRecord[]);
        }
      } catch {
        if (!active) return;
        setLoadError("حدث خطأ أثناء الاتصال بالخادم لتحميل المرفقات.");
        setItems([]);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void load();

    return () => {
      active = false;
    };
  }, [entityType, entityId]);

  const handleUpload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canAddNow || uploadingRef.current) return;

    setFeedback(null);
    if (!selectedFile) {
      setFeedback({ tone: "error", message: "يرجى اختيار ملف أولاً قبل الرفع." });
      return;
    }

    if (isHeicFile(selectedFile.name, selectedFile.type)) {
      setFeedback({
        tone: "error",
        message:
          "صيغة HEIC/HEIF غير مدعومة مباشرة في هذا المتصفح. يرجى تحويل الصورة إلى JPEG أو PNG أو التقاطها بصيغة متوافقة ثم إعادة الرفع.",
      });
      return;
    }

    if (selectedFile.size <= 0) {
      setFeedback({ tone: "error", message: "الملف المختار فارغ ولا يحتوي على بيانات." });
      return;
    }

    uploadingRef.current = true;
    setUploading(true);

    try {
      let fileToSend = selectedFile;
      let compressionNote = "";

      if (isImageMime(selectedFile.type) && selectedFile.size > COMPRESS_TRIGGER_BYTES) {
        try {
          const result = await compressImageIfNeeded(selectedFile);
          fileToSend = result.file;
          if (result.compressed) {
            compressionNote = ` (تم ضغط الصورة من ${formatAttachmentSize(result.originalSize)} إلى ${formatAttachmentSize(fileToSend.size)})`;
          }
        } catch {
          // Proceed with original file; server enforces exact limit
        }
      }

      if (fileToSend.size > MAX_UPLOAD_BYTES) {
        setFeedback({
          tone: "error",
          message: `حجم الملف (${formatAttachmentSize(fileToSend.size)}) يتجاوز الحد الأقصى المسموح به (${DEFAULT_ATTACHMENTS_MAX_MB} ميجابايت).`,
        });
        return;
      }

      const formData = new FormData();
      formData.append("entity_type", entityType);
      formData.append("entity_id", entityId);
      formData.append("category", category);
      if (supersedesTarget) {
        formData.append("supersedes_id", supersedesTarget.id);
      }
      if (notes.trim()) {
        formData.append("notes", notes.trim());
      }
      formData.append("file", fileToSend);

      const response = await fetch("/api/attachments/upload", {
        method: "POST",
        body: formData,
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        duplicateWarning?: boolean;
        duplicateCount?: number;
      } | null;

      if (!response.ok || !payload?.ok) {
        setFeedback({
          tone: "error",
          message: payload?.message || "تعذر رفع الملف. يرجى المحاولة مرة أخرى.",
        });
        return;
      }

      setSelectedFile(null);
      setSupersedesTarget(null);
      setNotes("");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      if (payload.duplicateWarning) {
        setFeedback({
          tone: "warning",
          message: `تم رفع المرفق بنجاح${compressionNote}، لكن تنبيه: يوجد نفس الملف (مطابقة بصمة SHA-256) في ${payload.duplicateCount ?? 1} سجل آخر (احتمال تكرار فاتورة).`,
        });
      } else {
        setFeedback({
          tone: "success",
          message: `تم رفع المرفق وتوثيقه بنجاح${compressionNote}.`,
        });
      }
      await fetchAttachments();
    } catch {
      setFeedback({
        tone: "error",
        message: "تعذر الاتصال بالخادم أثناء رفع الملف.",
      });
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  };

  const handleOpenAttachment = async (item: AttachmentRecord) => {
    if (actionBusyId) return;
    setActionBusyId(item.id);
    setFeedback(null);

    try {
      const res = await fetch(`/api/attachments/${encodeURIComponent(item.id)}/signed-url`, {
        method: "GET",
        cache: "no-store",
      });

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        url?: string;
        disposition?: "inline" | "attachment";
        mimeType?: string;
        fileName?: string;
        message?: string;
      } | null;

      if (!res.ok || !data?.ok || !data.url) {
        setFeedback({
          tone: "error",
          message: data?.message || "تعذر فتح المرفق أو ليس لديك صلاحية للوصول إليه.",
        });
        return;
      }

      if (data.disposition === "inline" && isImageMime(data.mimeType ?? item.mime_type)) {
        setPreview({
          url: data.url,
          fileName: data.fileName ?? item.file_name,
        });
        return;
      }

      if (data.disposition === "inline") {
        window.open(data.url, "_blank", "noopener,noreferrer");
        return;
      }

      const link = document.createElement("a");
      link.href = data.url;
      link.download = data.fileName ?? item.file_name;
      link.rel = "noopener noreferrer";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch {
      setFeedback({
        tone: "error",
        message: "تعذر الاتصال بالخادم لجلب رابط المرفق.",
      });
    } finally {
      setActionBusyId(null);
    }
  };

  const handleConfirmDelete = async (item: AttachmentRecord) => {
    if (actionBusyId) return;
    const trimmedReason = deleteReason.trim();
    if (!trimmedReason) {
      setFeedback({
        tone: "error",
        message: "يرجى إدخال سبب الحذف الإلزامي قبل التأكيد.",
      });
      return;
    }

    setActionBusyId(item.id);
    setFeedback(null);

    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.rpc("delete_record_attachment", {
        p_attachment_id: item.id,
        p_reason: trimmedReason,
      });

      if (error) {
        setFeedback({
          tone: "error",
          message:
            error.code === "42501"
              ? "غير مصرح لك بحذف هذا المرفق أو أن السجل مقفل."
              : "تعذر حذف المرفق. يرجى المحاولة مرة أخرى.",
        });
        return;
      }

      setConfirmDeleteId(null);
      setDeleteReason("");
      setFeedback({
        tone: "success",
        message: "تم حذف المرفق بنجاح (حذف منطقي مع توثيق السبب في سجل التدقيق).",
      });
      await fetchAttachments();
    } catch {
      setFeedback({
        tone: "error",
        message: "حدث خطأ أثناء حذف المرفق.",
      });
    } finally {
      setActionBusyId(null);
    }
  };

  return (
    <section
      dir={isRtl ? "rtl" : "ltr"}
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-border dark:bg-card sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Paperclip className="h-4 w-4 text-sky-700 dark:text-accent" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-foreground">
            {resolvedTitle} ({items.length})
          </h3>
          {lockMode === "locked" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30">
              <Lock className="h-3 w-3" />
              <span>
                {isRtl
                  ? `مقفل (${entityStatus ?? "—"})`
                  : `Locked (${entityStatus ?? "—"})`}
              </span>
            </span>
          ) : lockMode === "add_only" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30">
              <Lock className="h-3 w-3" />
              <span>
                {isRtl
                  ? "إضافة فقط — لا يمكن الحذف أو الاستبدال"
                  : "Add only — cannot delete or replace"}
              </span>
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void fetchAttachments()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-border dark:text-muted-foreground dark:hover:bg-muted"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{isRtl ? "تحديث" : "Refresh"}</span>
        </button>
      </div>

      {feedback ? (
        <div
          role={feedback.tone === "error" ? "alert" : "status"}
          className={`flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : feedback.tone === "warning"
                ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                : "border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          }`}
        >
          <div className="flex items-start gap-2">
            {feedback.tone === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : feedback.tone === "warning" ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="إغلاق التنبيه"
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {canAddNow ? (
        <form
          onSubmit={(e) => void handleUpload(e)}
          className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-border dark:bg-muted/30"
        >
          {supersedesTarget ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
              <span>
                رفع إصدار جديد بديل عن: <strong>{supersedesTarget.file_name}</strong> (v
                {(supersedesTarget.version ?? 1) + 1})
              </span>
              <button
                type="button"
                onClick={() => setSupersedesTarget(null)}
                className="text-sky-700 hover:underline dark:text-sky-300"
              >
                إلغاء الاستبدال
              </button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-foreground">
                {isRtl ? "تصنيف المرفق" : "Attachment Category"}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as AttachmentCategory)}
                disabled={uploading}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-border dark:bg-background dark:text-foreground"
              >
                {allowedCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {ATTACHMENT_CATEGORY_LABELS_AR[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-foreground">
                {isRtl
                  ? `الملف (حتى ${DEFAULT_ATTACHMENTS_MAX_MB} ميجابايت)`
                  : `File (up to ${DEFAULT_ATTACHMENTS_MAX_MB} MB)`}
              </label>
              <LocalizedFileInput
                inputRef={fileInputRef}
                disabled={uploading}
                accept=".png,.jpg,.jpeg,.webp,.pdf,.xlsx,image/png,image/jpeg,image/webp,application/pdf"
                capture={enableCameraCapture ? "environment" : undefined}
                selectedFileName={selectedFile?.name ?? null}
                onChange={(file) => setSelectedFile(file)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-foreground">
                {isRtl ? "ملاحظة (اختياري)" : "Note (optional)"}
              </label>
              <input
                type="text"
                maxLength={1000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={uploading}
                placeholder={
                  isRtl
                    ? "وصف مختصر للدليل أو رقم الفاتورة..."
                    : "Short description or invoice number..."
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-border dark:bg-background dark:text-foreground"
              />
            </div>

            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>
                {uploading
                  ? isRtl
                    ? "جاري الرفع..."
                    : "Uploading..."
                  : isRtl
                    ? "رفع المرفق"
                    : "Upload Attachment"}
              </span>
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-muted-foreground">
            {isRtl
              ? "الصيغ المدعومة فقط: PDF، JPEG، PNG، WebP، XLSX. يتم ضغط صور الموبايل الكبيرة تلقائياً قبل الرفع (لا يتم ضغط PDF أو XLSX)."
              : "Supported formats only: PDF, JPEG, PNG, WebP, XLSX. Large mobile images are compressed automatically before upload."}
          </p>
        </form>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500 dark:text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>جاري تحميل المرفقات...</span>
        </div>
      ) : loadError ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-red-200 bg-red-50/70 px-4 py-6 text-center text-xs text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
          <AlertCircle className="h-5 w-5" />
          <p>{loadError}</p>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-7 text-center text-xs text-slate-500 dark:border-border dark:bg-muted/20 dark:text-muted-foreground">
          لا توجد مرفقات مسجلة لهذا السجل حتى الآن.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 dark:divide-border dark:border-border">
          {items.map((item) => {
            const isBusy = actionBusyId === item.id;
            const canDelete = canRoleSoftDeleteAttachment({
              role: userRole,
              currentUserId,
              uploadedBy: item.uploaded_by,
              entityType,
              entityStatus,
              canUpload,
            });
            const canReplace = canUpload && lockMode === "writable";
            const isConfirming = confirmDeleteId === item.id;
            const isImg = isImageMime(item.mime_type);
            const isPdf = item.mime_type === "application/pdf";
            const versionNum = item.version ?? 1;

            return (
              <li
                key={item.id}
                className="flex flex-col gap-2.5 px-3.5 py-3 hover:bg-slate-50/60 dark:hover:bg-muted/20 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {getFileIcon(item.mime_type)}
                    <span className="truncate text-xs font-semibold text-slate-900 dark:text-foreground">
                      {item.file_name}
                    </span>
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${ATTACHMENT_CATEGORY_BADGE_CLASSES[item.category]}`}
                    >
                      {ATTACHMENT_CATEGORY_LABELS_AR[item.category]}
                    </span>
                    <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-slate-700 dark:bg-muted dark:text-muted-foreground">
                      v{versionNum}
                    </span>
                    {item.supersedes_id ? (
                      <span className="text-[10px] text-sky-700 dark:text-accent">
                        (تحديث لإصدار سابق)
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-muted-foreground">
                    <span className="tabular-nums">
                      {formatAttachmentSize(item.file_size_bytes)}
                    </span>
                    <span>
                      بواسطة:{" "}
                      {item.uploaded_by === currentUserId
                        ? "أنت"
                        : item.uploaded_by.slice(0, 8)}
                    </span>
                    <span>{formatRiyadhDate(item.created_at)}</span>
                  </div>
                  {item.notes ? (
                    <p className="text-[11px] text-slate-600 dark:text-muted-foreground">
                      {item.notes}
                    </p>
                  ) : null}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleOpenAttachment(item)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-border dark:bg-background dark:text-foreground dark:hover:bg-muted"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : isImg || isPdf ? (
                      <Eye className="h-3.5 w-3.5" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>{isImg ? "معاينة" : isPdf ? "عرض" : "تنزيل"}</span>
                  </button>

                  {canReplace ? (
                    <button
                      type="button"
                      disabled={isBusy || uploading}
                      onClick={() => {
                        setSupersedesTarget(item);
                        setCategory(item.category);
                        fileInputRef.current?.focus();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>إصدار جديد</span>
                    </button>
                  ) : null}

                  {canDelete ? (
                    isConfirming ? (
                      <div className="flex flex-wrap items-center gap-1">
                        <input
                          type="text"
                          value={deleteReason}
                          onChange={(e) => setDeleteReason(e.target.value)}
                          placeholder="سبب الحذف (إلزامي)..."
                          maxLength={1000}
                          className="w-40 rounded-lg border border-red-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-red-500/40 dark:bg-background dark:text-foreground"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !deleteReason.trim()}
                          onClick={() => void handleConfirmDelete(item)}
                          className="rounded-lg bg-red-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                        >
                          تأكيد
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            setDeleteReason("");
                          }}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-border dark:bg-background dark:text-muted-foreground"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmDeleteId(item.id);
                          setDeleteReason("");
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>حذف</span>
                      </button>
                    )
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {preview ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`معاينة ${preview.fileName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]"
          onClick={() => setPreview(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <p className="truncate text-sm font-semibold text-slate-900">
                {preview.fileName}
              </p>
              <button
                type="button"
                onClick={() => setPreview(null)}
                aria-label="إغلاق المعاينة"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex max-h-[80vh] items-center justify-center overflow-auto bg-slate-100 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={preview.url}
                alt={preview.fileName}
                className="max-h-[75vh] max-w-full rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
