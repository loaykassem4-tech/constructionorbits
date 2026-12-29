import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { LanguageProvider } from "@/components/LanguageProvider";
import { COMPANY_BRAND } from "@/lib/company-brand";
import { getLocaleDir } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n-server";
import "./globals.css";

const ibmPlexSansArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex-sans-arabic",
  display: "swap",
});

export const metadata: Metadata = {
  title: `${COMPANY_BRAND.shortNameEn} | لوحة العمليات التنفيذية`,
  description: `${COMPANY_BRAND.shortNameEn} — ${COMPANY_BRAND.taglineAr}`,
  icons: {
    icon: [
      { url: "/brand/favicon-coc.png", type: "image/png", sizes: "256x256" },
    ],
    shortcut: "/brand/favicon-coc.png",
    apple: "/brand/favicon-coc.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

const THEME_INIT_SCRIPT = `(function(){try{var k='coc-theme';var s=localStorage.getItem(k);var t=(s==='light'||s==='dark')?s:'dark';var r=document.documentElement;r.classList.toggle('dark',t==='dark');r.style.colorScheme=t;}catch(e){var r=document.documentElement;r.classList.add('dark');r.style.colorScheme='dark';}})();`;

const LOCALE_INIT_SCRIPT = `(function(){try{var k='coc-locale';var s=localStorage.getItem(k);if(s==='en'||s==='ar'){var r=document.documentElement;r.lang=s;r.dir=s==='ar'?'rtl':'ltr';}}catch(e){}})();`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const initialLocale = await getServerLocale();

  return (
    <html
      lang={initialLocale}
      dir={getLocaleDir(initialLocale)}
      suppressHydrationWarning
      className={ibmPlexSansArabic.variable}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: LOCALE_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        <LanguageProvider initialLocale={initialLocale}>
          {children}
        </LanguageProvider>
      </body>
    </html>
  );
}
