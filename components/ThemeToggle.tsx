"use client";

import { useCallback, useState } from "react";
import { Moon, Sun } from "lucide-react";

const THEME_STORAGE_KEY = "coc-theme";

function applyThemeToDocument(next: "dark" | "light") {
  const root = document.documentElement;
  root.classList.toggle("dark", next === "dark");
  root.style.colorScheme = next;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Ignore storage errors (private browsing / disabled storage)
  }
}

export function ThemeToggle() {
  const [label, setLabel] = useState("تبديل المظهر الداكن والفاتح");

  const handleToggle = useCallback(() => {
    const isCurrentlyDark = document.documentElement.classList.contains("dark");
    const nextTheme: "dark" | "light" = isCurrentlyDark ? "light" : "dark";
    applyThemeToDocument(nextTheme);
    setLabel(
      nextTheme === "dark"
        ? "التبديل إلى الوضع الفاتح"
        : "التبديل إلى الوضع الداكن"
    );
  }, []);

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={label}
      title={label}
      className="inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <Sun className="hidden h-4 w-4 text-warning dark:block" aria-hidden="true" />
      <Moon className="block h-4 w-4 text-primary dark:hidden" aria-hidden="true" />
      <span className="hidden dark:inline">الوضع الفاتح</span>
      <span className="inline dark:hidden">الوضع الداكن</span>
    </button>
  );
}
