"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from "lucide-react";
import {
  changeUserRoleAction,
  inviteUserAction,
  setUserActiveStatusAction,
} from "@/app/(dashboard)/users/actions";
import { useLanguage } from "@/components/LanguageProvider";
import { formatRiyadhDateTime } from "@/lib/format";
import {
  getRoleLabel,
  USER_ROLES,
  type UserRole,
} from "@/lib/permissions";
import type { ManagedUserRow } from "@/lib/types";

export function UsersManagementClient({
  users,
  currentAdminId,
  activeAdminCount,
}: {
  users: ManagedUserRow[];
  currentAdminId: string;
  activeAdminCount: number;
}) {
  const router = useRouter();
  const { locale, isRtl } = useLanguage();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteFullName, setInviteFullName] = useState("");
  const [inviteRole, setInviteRole] = useState<UserRole>("site_engineer");
  const [invitePhone, setInvitePhone] = useState("");
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const handleInviteSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (inviteSubmitting) return;

    setInviteError(null);
    setInviteSubmitting(true);

    try {
      const result = await inviteUserAction({
        email: inviteEmail,
        fullName: inviteFullName,
        role: inviteRole,
        phone: invitePhone,
      });

      if (!result.ok) {
        setInviteError(result.message);
        return;
      }

      setInviteOpen(false);
      setInviteEmail("");
      setInviteFullName("");
      setInviteRole("site_engineer");
      setInvitePhone("");
      setFeedback({ type: "success", message: result.message });
      router.refresh();
    } catch {
      setInviteError("تعذر الاتصال بالخادم لإرسال الدعوة.");
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleRoleChange = async (targetUserId: string, nextRole: string) => {
    if (busyUserId) return;
    setBusyUserId(targetUserId);
    setFeedback(null);

    try {
      const res = await changeUserRoleAction({
        targetUserId,
        newRole: nextRole,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        message: res.message,
      });
      router.refresh();
    } catch {
      setFeedback({
        type: "error",
        message: "تعذر تحديث الدور الوظيفي حالياً.",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleActive = async (
    targetUserId: string,
    nextIsActive: boolean
  ) => {
    if (busyUserId) return;
    setBusyUserId(targetUserId);
    setFeedback(null);

    try {
      const res = await setUserActiveStatusAction({
        targetUserId,
        nextIsActive,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        message: res.message,
      });
      router.refresh();
    } catch {
      setFeedback({
        type: "error",
        message: "تعذر تحديث حالة الحساب حالياً.",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {isRtl ? "إدارة المستخدمين والصلاحيات" : "Users & Access Management"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isRtl
              ? "دعوة أعضاء الفريق وتحديد الأدوار الوظيفية وتفعيل أو إيقاف الحسابات مع تسجيل كافة التغييرات في سجل التدقيق."
              : "Invite team members, assign roles, and activate or deactivate accounts with full audit logging."}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setInviteError(null);
            setInviteOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
        >
          <UserPlus className="h-4 w-4" />
          <span>{isRtl ? "دعوة مستخدم جديد" : "Invite New User"}</span>
        </button>
      </div>

      {feedback ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            feedback.type === "success"
              ? "border-emerald-300/70 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-red-300/70 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-danger" />
            )}
            <span className="font-medium">{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="rounded-md p-1 opacity-70 hover:opacity-100"
            aria-label="إغفاء التنبيه"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        <div className="overflow-x-auto">
          <table
            className={`w-full min-w-[820px] border-collapse text-sm ${
              isRtl ? "text-right" : "text-left"
            }`}
          >
            <thead>
              <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                <th className="px-4 py-3.5">
                  {isRtl ? "الاسم والبريد الإلكتروني" : "Name & Email"}
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  {isRtl ? "الدور الوظيفي" : "Role"}
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  {isRtl ? "الحالة" : "Status"}
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  {isRtl ? "آخر تسجيل دخول" : "Last Sign-In"}
                </th>
                <th className="whitespace-nowrap px-4 py-3.5">
                  {isRtl ? "الإجراءات" : "Actions"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {users.map((u) => {
                const isSelf = u.id === currentAdminId;
                const isBusy = busyUserId === u.id;
                const isLastActiveAdmin =
                  u.role === "admin" && u.is_active && activeAdminCount <= 1;

                return (
                  <tr
                    key={u.id}
                    className="align-middle transition-colors hover:bg-muted/40"
                  >
                    <td className="px-4 py-4">
                      <div className="flex items-center gap-2">
                        <p className="font-semibold text-foreground">
                          {u.full_name}
                        </p>
                        {isSelf ? (
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary ring-1 ring-inset ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30">
                            {isRtl ? "أنت" : "You"}
                          </span>
                        ) : null}
                      </div>
                      <p
                        dir="ltr"
                        className="mt-0.5 text-right text-xs text-muted-foreground"
                      >
                        {u.email || "—"}
                      </p>
                    </td>

                    <td className="whitespace-nowrap px-4 py-4">
                      <select
                        aria-label={`الدور الوظيفي للمستخدم ${u.full_name}`}
                        disabled={isBusy || isLastActiveAdmin}
                        value={u.role ?? ""}
                        onChange={(e) => {
                          if (e.target.value) {
                            void handleRoleChange(u.id, e.target.value);
                          }
                        }}
                        className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {!u.role ? (
                          <option value="">اختر دوراً...</option>
                        ) : null}
                        {USER_ROLES.map((roleKey) => (
                          <option key={roleKey} value={roleKey}>
                            {getRoleLabel(roleKey, locale)}
                          </option>
                        ))}
                      </select>
                      {isLastActiveAdmin ? (
                        <p className="mt-1 text-[11px] text-warning">
                          {isRtl ? "آخر مدير نظام نشط" : "Last active admin"}
                        </p>
                      ) : null}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4">
                      {u.is_active ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-900 ring-1 ring-inset ring-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          {isRtl ? "نشط" : "Active"}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-900 ring-1 ring-inset ring-red-300 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/30">
                          <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                          {isRtl ? "موقوف" : "Inactive"}
                        </span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-xs text-muted-foreground">
                      {formatRiyadhDateTime(
                        u.last_sign_in_at,
                        isRtl ? "لم يسجل الدخول بعد" : "Never signed in",
                        locale
                      )}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4">
                      {u.is_active ? (
                        <button
                          type="button"
                          disabled={isBusy || isSelf || isLastActiveAdmin}
                          onClick={() => void handleToggleActive(u.id, false)}
                          title={
                            isSelf
                              ? isRtl
                                ? "لا يمكنك إيقاف حسابك الشخصي"
                                : "You cannot deactivate your own account"
                              : isLastActiveAdmin
                                ? isRtl
                                  ? "لا يمكن إيقاف آخر مدير نظام نشط"
                                  : "Cannot deactivate the last active admin"
                                : isRtl
                                  ? "إيقاف الحساب"
                                  : "Deactivate account"
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-red-300/70 bg-card px-3 py-1.5 text-xs font-semibold text-danger transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-500/30 dark:hover:bg-red-500/10"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <UserX className="h-3.5 w-3.5" />
                          )}
                          <span>{isRtl ? "إيقاف الحساب" : "Deactivate"}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy || !u.has_profile}
                          onClick={() => void handleToggleActive(u.id, true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <UserCheck className="h-3.5 w-3.5" />
                          )}
                          <span>{isRtl ? "تفعيل الحساب" : "Activate"}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invite User Modal */}
      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="invite-user-modal-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => {
              if (!inviteSubmitting) setInviteOpen(false);
            }}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
              <div>
                <h2
                  id="invite-user-modal-title"
                  className="text-base font-bold text-foreground"
                >
                  دعوة مستخدم جديد
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  سيتم إرسال رابط دعوة لتعيين كلمة المرور وتفعيل الحساب.
                </p>
              </div>
              <button
                type="button"
                disabled={inviteSubmitting}
                onClick={() => setInviteOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleInviteSubmit} className="mt-4 space-y-4">
              {inviteError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-300/70 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                  <span>{inviteError}</span>
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="invite-full-name"
                  className="mb-1.5 block text-xs font-semibold text-foreground"
                >
                  الاسم الكامل <span className="text-danger">*</span>
                </label>
                <input
                  id="invite-full-name"
                  type="text"
                  required
                  disabled={inviteSubmitting}
                  value={inviteFullName}
                  onChange={(e) => setInviteFullName(e.target.value)}
                  placeholder="مثال: م. عبدالله الغامدي"
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="invite-email"
                  className="mb-1.5 block text-xs font-semibold text-foreground"
                >
                  البريد الإلكتروني <span className="text-danger">*</span>
                </label>
                <input
                  id="invite-email"
                  type="email"
                  dir="ltr"
                  required
                  disabled={inviteSubmitting}
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="engineer@company.sa"
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-left text-sm text-foreground focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="invite-role"
                  className="mb-1.5 block text-xs font-semibold text-foreground"
                >
                  الدور الوظيفي <span className="text-danger">*</span>
                </label>
                <select
                  id="invite-role"
                  value={inviteRole}
                  disabled={inviteSubmitting}
                  onChange={(e) => setInviteRole(e.target.value as UserRole)}
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm font-medium text-foreground focus:border-accent focus:outline-none"
                >
                  {USER_ROLES.map((roleKey) => (
                    <option key={roleKey} value={roleKey}>
                      {getRoleLabel(roleKey, locale)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="invite-phone"
                  className="mb-1.5 block text-xs font-semibold text-foreground"
                >
                  رقم الجوال (اختياري)
                </label>
                <input
                  id="invite-phone"
                  type="tel"
                  dir="ltr"
                  disabled={inviteSubmitting}
                  value={invitePhone}
                  onChange={(e) => setInvitePhone(e.target.value)}
                  placeholder="+9665XXXXXXXX"
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-left text-sm text-foreground focus:border-accent focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  disabled={inviteSubmitting}
                  onClick={() => setInviteOpen(false)}
                  className="rounded-xl border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={inviteSubmitting}
                  className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
                >
                  {inviteSubmitting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>جارٍ إرسال الدعوة...</span>
                    </>
                  ) : (
                    <span>إرسال الدعوة</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
