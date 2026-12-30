"use client";

import { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  Lock,
  Upload,
} from "lucide-react";
import { useLanguage } from "@/components/LanguageProvider";
import {
  ATTACHMENT_CATEGORY_LABELS_AR,
  ATTACHMENT_CATEGORY_LABELS_EN,
  formatAttachmentSize,
  getAttachmentLockMode,
  getCategoriesForEntity,
  type AttachmentCategory,
  type AttachmentRecord,
} from "@/lib/attachment-types";
import type { UserRole } from "@/lib/permissions";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const MAX_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

async function computeSha256Browser(file: File): Promise<string | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

export function PreconAttachmentsPanel({
  studyId,
  studyStatus,
  attachments,
  userRole,
  onUploaded,
}: {
  studyId: string;
  studyStatus: string;
  attachments: AttachmentRecord[];
  userRole: UserRole;
  onUploaded: () => void;
}) {
  const { locale, isRtl } = useLanguage();
  const isEn = locale === "en";
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const lockMode = getAttachmentLockMode("precon_study", studyStatus);
  const canUpload =
    (userRole === "admin" || userRole === "pm" || userRole === "tech_office") &&
    lockMode === "writable";
  const categories = getCategoriesForEntity("precon_study", userRole);

  const [category, setCategory] = useState<AttachmentCategory>("general");
  const [notes, setNotes] = useState("");
  const [uploading, setUploading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setNotice(null);

    if (file.size <= 0) {
      setNotice({ tone: "error", message: isEn ? "File is empty." : "الملف فارغ." });
      return;
    }
    if (file.size > MAX_BYTES) {
      setNotice({
        tone: "error",
        message: isEn ? "Max file size is 25 MB." : "الحد الأقصى لحجم الملف 25 ميجابايت.",
      });
      return;
    }
    const mimeType = (file.type || "").toLowerCase();
    if (!ALLOWED_MIMES.has(mimeType)) {
      setNotice({
        tone: "error",
        message: isEn
          ? "Allowed: PDF, JPEG, PNG, WebP, XLSX."
          : "الصيغ المسموح بها: PDF, JPEG, PNG, WebP, XLSX فقط.",
      });
      return;
    }

    setUploading(true);
    try {
      const sha256 = await computeSha256Browser(file);

      const intentRes = await fetch("/api/attachments/intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity_type: "precon_study",
          entity_id: studyId,
          category,
          file_name: file.name,
          mime_type: mimeType,
          expected_size_bytes: file.size,
          notes: notes.trim() || null,
          sha256,
        }),
      });

      const intentData = (await intentRes.json()) as {
        ok?: boolean;
        attachment_id?: string;
        storage_path?: string;
        bucket?: string;
        message?: string;
      };

      if (!intentRes.ok || !intentData.ok || !intentData.attachment_id || !intentData.storage_path) {
        setNotice({
          tone: "error",
          message: intentData.message ?? (isEn ? "Failed to init upload." : "تعذر إنشاء طلب الرفع."),
        });
        return;
      }

      const supabase = createSupabaseBrowserClient();
      const { error: uploadErr } = await supabase.storage
        .from(intentData.bucket ?? "coc-attachments")
        .upload(intentData.storage_path, file, { contentType: mimeType, upsert: false });

      if (uploadErr) {
        setNotice({
          tone: "error",
          message: isEn ? "Direct storage upload failed." : "فشل رفع الملف إلى التخزين.",
        });
        return;
      }

      const finalizeRes = await fetch("/api/attachments/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attachment_id: intentData.attachment_id,
          sha256,
        }),
      });
      const finalizeData = (await finalizeRes.json()) as { ok?: boolean; message?: string };
      if (!finalizeRes.ok || !finalizeData.ok) {
        setNotice({
          tone: "error",
          message: finalizeData.message ?? (isEn ? "Finalize failed." : "تعذر اعتماد الملف."),
        });
        return;
      }

      setNotes("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      setNotice({
        tone: "success",
        message: isEn ? "Attachment uploaded (≤ 25 MB direct storage)." : "تم رفع المرفق بنجاح.",
      });
      onUploaded();
    } catch {
      setNotice({
        tone: "error",
        message: isEn ? "Network error." : "حدث خطأ أثناء الاتصال.",
      });
    } finally {
      setUploading(false);
    }
  };

  const handleOpen = async (attId: string) => {
    setDownloadingId(attId);
    try {
      const res = await fetch(`/api/attachments/${attId}/signed-url`, { cache: "no-store" });
      const data = (await res.json()) as { ok?: boolean; url?: string; message?: string };
      if (res.ok && data.ok && data.url) {
        window.open(data.url, "_blank", "noopener,noreferrer");
      } else {
        setNotice({ tone: "error", message: data.message ?? (isEn ? "Cannot open file." : "تعذر فتح الملف.") });
      }
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-card p-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-foreground">
          <FileText className="h-4 w-4 text-primary dark:text-accent" />
          <span>
            {isEn
              ? `Study Attachments (${attachments.length}) — ≤ 25 MB`
              : `مرفقات الدراسة (${attachments.length}) — حتى 25 ميجابايت`}
          </span>
        </div>
        {lockMode === "locked" ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-500/20 dark:text-slate-300">
            <Lock className="h-3 w-3" />
            <span>{isEn ? "Frozen / Locked" : "مجمد / مقفل"}</span>
          </span>
        ) : null}
      </div>

      {notice ? (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
            notice.tone === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          }`}
        >
          {notice.tone === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      ) : null}

      {canUpload ? (
        <div className="grid grid-cols-1 gap-2 rounded-xl border border-dashed border-border bg-muted/20 p-3 sm:grid-cols-4">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as AttachmentCategory)}
            className="rounded-lg border border-border bg-background px-2.5 py-1.5"
          >
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {isRtl ? ATTACHMENT_CATEGORY_LABELS_AR[cat] : ATTACHMENT_CATEGORY_LABELS_EN[cat]}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={isEn ? "Optional notes..." : "ملاحظات اختيارية..."}
            className="rounded-lg border border-border bg-background px-2.5 py-1.5 sm:col-span-2"
          />
          <div className="flex justify-end">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx"
              className="sr-only"
              onChange={(e) => void handleFileSelected(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground disabled:opacity-60"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              <span>{isEn ? "Upload" : "رفع ملف"}</span>
            </button>
          </div>
        </div>
      ) : null}

      {attachments.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          {isEn ? "No attachments yet." : "لا توجد مرفقات حالياً."}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {attachments.map((att) => (
            <li key={att.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-foreground">{att.file_name}</p>
                <p className="text-[10px] text-muted-foreground tabular-nums">
                  {isRtl
                    ? ATTACHMENT_CATEGORY_LABELS_AR[att.category]
                    : ATTACHMENT_CATEGORY_LABELS_EN[att.category]}{" "}
                  • {formatAttachmentSize(att.file_size_bytes)}
                </p>
              </div>
              <button
                type="button"
                disabled={downloadingId === att.id}
                onClick={() => void handleOpen(att.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold hover:bg-muted"
              >
                {downloadingId === att.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Download className="h-3 w-3" />
                )}
                <span>{isEn ? "Open" : "عرض"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
