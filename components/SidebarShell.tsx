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
  Menu,
  X,
} from "lucide-react";

const NAV_ITEMS = [
  {
    href: "/",
    label: "نظرة عامة",
    icon: LayoutDashboard,
  },
  {
    href: "/projects",
    label: "المشاريع والرقابة",
    icon: FolderKanban,
  },
  {
    href: "/quotes",
    label: "مراجعة عروض الأسعار",
    icon: FileSpreadsheet,
  },
  {
    href: "/daily-logs",
    label: "يوميات الموقع",
    icon: ClipboardList,
  },
  {
    href: "/assistant",
    label: "المساعد الذكي",
    icon: Bot,
  },
] as const;

export function SidebarShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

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

      {/* Navigation Links */}
      <nav className="flex-1 space-y-1.5 overflow-y-auto px-3 py-5" aria-label="التنقل الرئيسي">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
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
                  active ? "text-sky-400" : "text-slate-400 group-hover:text-slate-200"
                }`}
              />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Regional Context Footer */}
      <div className="border-t border-slate-800/80 p-4">
        <div className="rounded-xl bg-slate-900/90 px-3.5 py-3 ring-1 ring-slate-800">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <Clock className="h-3.5 w-3.5 text-sky-400" />
            <span>المملكة العربية السعودية</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            التوقيت: الرياض (Asia/Riyadh) • العملة: ريال سعودي (SAR)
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
            <p className="text-[11px] text-slate-400">Construction Orbits</p>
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
