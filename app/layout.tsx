import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { COMPANY_BRAND } from "@/lib/company-brand";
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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      suppressHydrationWarning
      className={ibmPlexSansArabic.variable}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
