"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bot,
  Building2,
  ClipboardList,
  Clock,
  FileSpreadsheet,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { signOutAction } from "@/app/(auth)/actions";
import {
  getPermittedNavItems,
  ROLE_BADGE_CLASSES,
  ROLE_LABELS_AR,
  type NavItemDefinition,
  type UserRole,
} from "@/lib/permissions";

const NAV_ICONS: Record<NavItemDefinition["href"], LucideIcon> = {
  "/": LayoutDashboard,
  "/projects": FolderKanban,
  "/materials": Package,
  "/quotes": FileSpreadsheet,
  "/daily-logs": ClipboardList,
  "/assistant": Bot,
  "/users": Users,
};

export interface SidebarUserSummary {
  fullName: string;
  role: UserRole;
}

export function SidebarShell({
  user,
  children,
}: {
  user: SidebarUserSummary;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const permittedItems = getPermittedNavItems(user.role);
  const roleLabel = ROLE_LABELS_AR[user.role];
  const roleBadgeClass = ROLE_BADGE_CLASSES[user.role];

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const navContent = (
    <div className="flex h-full flex-col bg-[#0F172A] text-slate-100">
      {/* Brand Header */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-5">
        <Link
          href="/"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-3"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
            <Building2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-base font-bold tracking-tight text-white">
              كونستراكشن أوربتس
            </p>
            <p className="truncate text-xs font-medium text-slate-400">
              Construction Orbits
            </p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          aria-label="إغلاق القائمة"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Permitted Navigation Links */}
      <nav
        className="flex-1 space-y-1.5 overflow-y-auto px-3 py-5"
        aria-label="التنقل الرئيسي"
      >
        {permittedItems.map((item) => {
          const Icon = NAV_ICONS[item.href];
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`group flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                active
                  ? "bg-sky-500/15 text-white ring-1 ring-sky-500/30"
                  : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
              }`}
            >
              <Icon
                className={`h-5 w-5 shrink-0 transition-colors ${
                  active
                    ? "text-sky-400"
                    : "text-slate-400 group-hover:text-slate-200"
                }`}
              />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Authenticated User Identity, Role Badge & Sign Out */}
      <div className="space-y-3 border-t border-slate-800/80 p-4">
        <div className="rounded-xl bg-slate-900/90 p-3.5 ring-1 ring-slate-800">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate text-sm font-bold text-white">
              {user.fullName}
            </p>
            <span
              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${roleBadgeClass}`}
            >
              {roleLabel}
            </span>
          </div>

          <form action={signOutAction} className="mt-3">
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700/80 bg-slate-800/70 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-red-500/40 hover:bg-red-500/15 hover:text-red-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>تسجيل الخروج</span>
            </button>
          </form>
        </div>

        {/* Regional Context Footer */}
        <div className="rounded-xl bg-slate-900/60 px-3.5 py-2.5 ring-1 ring-slate-800/70">
          <div className="flex items-center gap-2 text-[11px] font-medium text-slate-300">
            <Clock className="h-3.5 w-3.5 text-sky-400" />
            <span>المملكة العربية السعودية</span>
          </div>
          <p className="mt-0.5 text-[10px] text-slate-400">
            Asia/Riyadh • ريال سعودي (SAR)
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      {/* Mobile Top Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-[#0F172A] px-4 py-3 text-white lg:hidden">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400">
            <Building2 className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-bold leading-tight">كونستراكشن أوربتس</p>
            <p className="text-[11px] text-slate-400">{roleLabel}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="rounded-lg p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
          aria-label="فتح القائمة"
        >
          <Menu className="h-5 w-5" />
        </button>
      </header>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 right-0 z-50 w-72 max-w-[85vw] shadow-2xl">
            {navContent}
          </aside>
        </div>
      )}

      {/* Desktop Fixed Right Sidebar (RTL) */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:right-0 lg:z-40 lg:block lg:w-72 lg:border-l lg:border-slate-800">
        {navContent}
      </aside>

      {/* Main Content */}
      <main className="min-h-screen lg:pr-72">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </div>
      </main>
    </div>
  );
}
