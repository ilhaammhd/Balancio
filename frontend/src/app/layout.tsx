import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { FinanceProvider } from "@/components/finance/finance-provider";
import { PersistentShell } from "@/components/layout/app-shell";
import { PwaProvider } from "@/components/pwa/pwa-provider";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F6F7F4" },
    { media: "(prefers-color-scheme: dark)", color: "#080808" },
  ],
};

export const metadata: Metadata = {
  applicationName: "Balancio",
  title: "Balancio — Personal AI Accountant",
  description:
    "Apple-inspired Liquid Glass personal finance assistant for salary, expenses, commitments, analytics, and AI guidance.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Balancio",
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/icons/favicon.png?v=2", sizes: "64x64", type: "image/png" },
      { url: "/icons/icon-192.png?v=2", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png?v=2", sizes: "512x512", type: "image/png" },
    ],
    shortcut: ["/icons/favicon.png?v=2"],
    apple: [
      {
        url: "/icons/apple-touch-icon.png?v=2",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen font-sans">
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          storageKey="balancio-forest-theme"
          enableSystem={false}
          disableTransitionOnChange
        >
          <PwaProvider>
            <FinanceProvider>
              <PersistentShell>{children}</PersistentShell>
            </FinanceProvider>
          </PwaProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
