"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bot,
  BookUser,
  Building2,
  ClipboardCheck,
  ClipboardList,
  Compass,
  Clock,
  ClockAlert,
  FileSpreadsheet,
  FolderKanban,
  FileCheck2,
  Handshake,
  HardHat,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PackageCheck,
  ReceiptText,
  ShieldCheck,
  ShoppingCart,
  Users,
  UsersRound,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { signOutAction } from "@/app/(auth)/actions";
import { useLanguage } from "@/components/LanguageProvider";
import { LanguageToggle } from "@/components/LanguageToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import { BRAND_ASSETS, COMPANY_BRAND } from "@/lib/company-brand";
import {
  getNavItemLabel,
  getPermittedNavItems,
  getRoleLabel,
  ROLE_BADGE_CLASSES,
  type NavItemDefinition,
  type UserRole,
} from "@/lib/permissions";

const NAV_ICONS: Record<NavItemDefinition["href"], LucideIcon> = {
  "/": LayoutDashboard,
  "/projects": FolderKanban,
  "/workforce": HardHat,
  "/custodies": Wallet,
  "/procurement/purchase-orders": ShoppingCart,
  "/procurement/grns": PackageCheck,
  "/procurement/invoices": ReceiptText,
  "/materials": Package,
  "/subcontracts": Handshake,
  "/subcontractors": BookUser,
  "/guarantees": ShieldCheck,
  "/quotes": FileSpreadsheet,
  "/daily-logs": ClipboardList,
  "/inspections": ClipboardCheck,
  "/submittals": FileCheck2,
  "/precon": Compass,
  "/delays": ClockAlert,
  "/team": UsersRound,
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
  const { locale, isRtl } = useLanguage();
  const [mobileOpen, setMobileOpen] = useState(false);

  // Keep /assistant route & lib/permissions.ts intact; replace sidebar entry with floating Copilot
  const permittedItems = getPermittedNavItems(user.role).filter(
    (item) => item.href !== "/assistant"
  );
  const roleLabel = getRoleLabel(user.role, locale);
  const roleBadgeClass = ROLE_BADGE_CLASSES[user.role];

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const tagline = isRtl
    ? COMPANY_BRAND.taglineAr
    : "Plan with precision, execute with excellence";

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
            <p className="truncate text-sm font-bold tracking-tight text-sidebar-foreground" dir="ltr">
              {COMPANY_BRAND.shortNameEn}
            </p>
            <p className="truncate text-[11px] font-medium text-muted-foreground">
              {tagline}
            </p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:hidden"
          aria-label={isRtl ? "إغلاق القائمة" : "Close menu"}
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Permitted Navigation Links */}
      <nav
        className="flex-1 space-y-1 overflow-y-auto px-3 py-4"
        aria-label={isRtl ? "التنقل الرئيسي" : "Main navigation"}
      >
        {(() => {
          const procurementItems = permittedItems.filter(
            (i) => i.group === "procurement"
          );
          const contractsItems = permittedItems.filter(
            (i) => i.group === "contracts_guarantees"
          );
          const rendered: React.ReactNode[] = [];
          let procurementRendered = false;
          let contractsRendered = false;

          const renderLink = (item: NavItemDefinition) => {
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
                <span className="truncate">{getNavItemLabel(item, locale)}</span>
              </Link>
            );
          };

          for (const item of permittedItems) {
            if (item.group === "procurement") {
              if (!procurementRendered) {
                procurementRendered = true;
                rendered.push(
                  <div
                    key="group-procurement"
                    className="my-2 space-y-1 border-y border-sidebar-border/70 py-2"
                  >
                    <p className="px-3.5 pb-1 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">
                      {isRtl ? "المشتريات" : "Procurement"}
                    </p>
                    {procurementItems.map(renderLink)}
                  </div>
                );
              }
              continue;
            }
            if (item.group === "contracts_guarantees") {
              if (!contractsRendered) {
                contractsRendered = true;
                rendered.push(
                  <div
                    key="group-contracts-guarantees"
                    className="my-2 space-y-1 border-b border-sidebar-border/70 pb-2"
                  >
                    <p className="px-3.5 pb-1 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">
                      {isRtl ? "العقود والضمانات" : "Contracts & Guarantees"}
                    </p>
                    {contractsItems.map(renderLink)}
                  </div>
                );
              }
              continue;
            }
            rendered.push(renderLink(item));
          }

          return rendered;
        })()}
      </nav>

      {/* User Identity & Regional Context */}
      <div className="space-y-3 border-t border-sidebar-border p-4">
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
              <span>{isRtl ? "تسجيل الخروج" : "Sign Out"}</span>
            </button>
          </form>
        </div>

        {/* Regional Context Footer */}
        <div className="rounded-xl border border-border/70 bg-muted/50 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-[11px] font-medium text-foreground">
            <Clock className="h-3.5 w-3.5 text-primary dark:text-accent" />
            <span>
              {isRtl ? "المملكة العربية السعودية" : "Kingdom of Saudi Arabia"}
            </span>
          </div>
          <p className="mt-0.5 text-[10px] text-muted-foreground">
            {isRtl
              ? "Asia/Riyadh • ريال سعودي (SAR)"
              : "Asia/Riyadh • Saudi Riyal (SAR)"}
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Sticky Top Bar (Mobile + Desktop) */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-border bg-card/95 px-4 py-3 backdrop-blur-sm print:hidden lg:ms-72 lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:hidden"
            aria-label={isRtl ? "فتح القائمة" : "Open menu"}
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2.5 lg:hidden">
            <BrandLogoMark compact />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight text-foreground" dir="ltr">
                {COMPANY_BRAND.shortNameEn}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {roleLabel}
              </p>
            </div>
          </div>
          <div className="hidden min-w-0 lg:block">
            <p className="truncate text-xs font-semibold text-muted-foreground" dir="ltr">
              {COMPANY_BRAND.shortNameEn}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <LanguageToggle />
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
          <aside className="fixed inset-y-0 start-0 z-50 w-72 max-w-[85vw] border-e border-sidebar-border shadow-2xl">
            {navContent}
          </aside>
        </div>
      )}

      {/* Desktop Fixed Sidebar (auto-flips RTL right / LTR left via logical properties) */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:start-0 lg:z-40 lg:block lg:w-72 lg:border-e lg:border-sidebar-border">
        {navContent}
      </aside>

      {/* Main Content (pb-24/pb-28 keeps bottom form actions clear of floating buttons) */}
      <main className="min-h-[calc(100vh-3.75rem)] lg:ms-72">
        <div className="mx-auto max-w-7xl px-4 pt-6 pb-28 sm:px-6 lg:px-8 lg:pb-24">
          {children}
        </div>
      </main>
    </div>
  );
}
