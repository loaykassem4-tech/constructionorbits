"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_LOCALE, getLocaleDir, type Locale } from "@/lib/i18n";

export const LOCALE_STORAGE_KEY = "coc-locale";
export const LOCALE_COOKIE_NAME = "coc-locale";

function isLocale(value: unknown): value is Locale {
  return value === "ar" || value === "en";
}

function applyLocaleToDocument(next: Locale) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.lang = next;
  root.dir = getLocaleDir(next);
}

function persistLocale(next: Locale) {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    // Ignore storage errors (private browsing / disabled storage)
  }
  try {
    document.cookie = `${LOCALE_COOKIE_NAME}=${next}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    // Ignore cookie write errors
  }
}

export interface LanguageContextValue {
  locale: Locale;
  dir: "rtl" | "ltr";
  isRtl: boolean;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
}

const LanguageContext = createContext<LanguageContextValue>({
  locale: DEFAULT_LOCALE,
  dir: getLocaleDir(DEFAULT_LOCALE),
  isRtl: DEFAULT_LOCALE === "ar",
  setLocale: () => {},
  toggleLocale: () => {},
});

export function LanguageProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: Locale;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  // Ensure document attributes and cookie stay synced with any pre-existing localStorage preference
  useEffect(() => {
    try {
      const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
      if (isLocale(stored) && stored !== initialLocale) {
        persistLocale(stored);
        applyLocaleToDocument(stored);
        router.refresh();
        return;
      }
    } catch {
      // Ignore storage errors
    }
    applyLocaleToDocument(initialLocale);
    persistLocale(initialLocale);
  }, [initialLocale, router]);

  const setLocale = useCallback(
    (next: Locale) => {
      if (next === locale) return;
      setLocaleState(next);
      applyLocaleToDocument(next);
      persistLocale(next);
      router.refresh();
    },
    [locale, router]
  );

  const toggleLocale = useCallback(() => {
    const next: Locale = locale === "ar" ? "en" : "ar";
    setLocale(next);
  }, [locale, setLocale]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      locale,
      dir: getLocaleDir(locale),
      isRtl: locale === "ar",
      setLocale,
      toggleLocale,
    }),
    [locale, setLocale, toggleLocale]
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
