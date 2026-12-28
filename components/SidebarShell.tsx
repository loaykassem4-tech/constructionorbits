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
  HardHat,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  Package,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { signOutAction } from "@/app/(auth)/actions";
import { ThemeToggle } from "@/components/ThemeToggle";
import { BRAND_ASSETS, COMPANY_BRAND } from "@/lib/company-brand";
import {
  getPermittedNavItems,
  ROLE_BADGE_CLASSES,
  ROLE_LABELS_AR,
  type NavItemDefinition,
  type UserRole,
} from "@/lib/permissions";
import { WHATSAPP_URL } from "@/lib/whatsapp";

const NAV_ICONS: Record<NavItemDefinition["href"], LucideIcon> = {
  "/": LayoutDashboard,
  "/projects": FolderKanban,
  "/workforce": HardHat,
  "/custodies": Wallet,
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

function BrandLogoMark({ compact = false }: { compact?: boolean }) {
  const [darkLogoFailed, setDarkLogoFailed] = useState(false);
  const [lightLogoFailed, setLightLogoFailed] = useState(false);

  const boxClass = compact ? "h-9 w-9 rounded-lg" : "h-11 w-11 rounded-xl";

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden border border-border bg-card shadow-xs ${boxClass}`}
    >
      {!darkLogoFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={BRAND_ASSETS.logoWhite}
          alt={COMPANY_BRAND.nameAr}
          onError={() => setDarkLogoFailed(true)}
          className="hidden h-full w-full object-cover dark:block"
        />
      ) : (
        <Building2
          className="hidden h-5 w-5 text-accent dark:block"
          aria-hidden="true"
        />
      )}

      {!lightLogoFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={BRAND_ASSETS.logoBlue}
          alt={COMPANY_BRAND.nameAr}
          onError={() => setLightLogoFailed(true)}
          className="block h-full w-full object-cover dark:hidden"
        />
      ) : (
        <Building2
          className="block h-5 w-5 text-primary dark:hidden"
          aria-hidden="true"
        />
      )}
    </div>
  );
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

  // Keep /assistant route & lib/permissions.ts intact; replace sidebar entry with floating Copilot
  const permittedItems = getPermittedNavItems(user.role).filter(
    (item) => item.href !== "/assistant"
  );
  const roleLabel = ROLE_LABELS_AR[user.role];
  const roleBadgeClass = ROLE_BADGE_CLASSES[user.role];

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const navContent = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand Header */}
      <div className="flex items-center justify-between gap-2 border-b border-sidebar-border px-4 py-4">
        <Link
          href="/"
          onClick={() => setMobileOpen(false)}
          className="flex min-w-0 items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <BrandLogoMark />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-sidebar-foreground">
              {COMPANY_BRAND.shortNameAr}
            </p>
            <p className="truncate text-[11px] font-medium text-muted-foreground">
              {COMPANY_BRAND.taglineAr}
            </p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:hidden"
          aria-label="إغلاق القائمة"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Permitted Navigation Links */}
      <nav
        className="flex-1 space-y-1 overflow-y-auto px-3 py-4"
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
              className={`group flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                active
                  ? "bg-primary/12 font-semibold text-primary ring-1 ring-inset ring-primary/25 dark:bg-accent/15 dark:text-accent dark:ring-accent/30"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <Icon
                className={`h-5 w-5 shrink-0 transition-colors ${
                  active
                    ? "text-primary dark:text-accent"
                    : "text-muted-foreground group-hover:text-foreground"
                }`}
              />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* WhatsApp Entry, User Identity & Regional Context */}
      <div className="space-y-3 border-t border-sidebar-border p-4">
        <a
          href={WHATSAPP_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => setMobileOpen(false)}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-600/30 bg-emerald-600/10 px-3.5 py-2.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-600/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
        >
          <MessageCircle className="h-4 w-4 shrink-0" />
          <span className="truncate">مساعدة أو رفع يومية عبر واتساب</span>
        </a>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate text-sm font-bold text-foreground">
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
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-muted/70 px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:border-danger/40 hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>تسجيل الخروج</span>
            </button>
          </form>
        </div>

        {/* Regional Context Footer */}
        <div className="rounded-xl border border-border/70 bg-muted/50 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-[11px] font-medium text-foreground">
            <Clock className="h-3.5 w-3.5 text-primary dark:text-accent" />
            <span>المملكة العربية السعودية</span>
          </div>
          <p className="mt-0.5 text-[10px] text-muted-foreground">
            Asia/Riyadh • ريال سعودي (SAR)
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Sticky Top Bar (Mobile + Desktop) */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-border bg-card/95 px-4 py-3 backdrop-blur-sm print:hidden lg:ps-8 lg:pe-8 lg:ms-72">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:hidden"
            aria-label="فتح القائمة"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2.5 lg:hidden">
            <BrandLogoMark compact />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight text-foreground">
                {COMPANY_BRAND.shortNameAr}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {roleLabel}
              </p>
            </div>
          </div>
          <div className="hidden min-w-0 lg:block">
            <p className="truncate text-xs font-semibold text-muted-foreground">
              {COMPANY_BRAND.nameAr}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <ThemeToggle />
        </div>
      </header>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 right-0 z-50 w-72 max-w-[85vw] border-l border-sidebar-border shadow-2xl">
            {navContent}
          </aside>
        </div>
      )}

      {/* Desktop Fixed Right Sidebar (RTL) */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:right-0 lg:z-40 lg:block lg:w-72 lg:border-l lg:border-sidebar-border">
        {navContent}
      </aside>

      {/* Main Content (extra bottom padding keeps last table rows clear of floating buttons) */}
      <main className="min-h-[calc(100vh-3.75rem)] lg:ps-0 lg:ms-72">
        <div className="mx-auto max-w-7xl px-4 pt-6 pb-28 sm:px-6 lg:px-8 lg:pb-24">
          {children}
        </div>
      </main>
    </div>
  );
}
