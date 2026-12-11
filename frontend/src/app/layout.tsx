import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { FinanceProvider } from "@/components/finance/finance-provider";
import { PersistentShell } from "@/components/layout/app-shell";
import { NativeAppProvider } from "@/components/native/native-app-provider";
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
  description: "Private on-phone personal finance app with AI guidance.",
  formatDetection: { telephone: false },
  icons: { icon: [{ url: "/icons/favicon.png", type: "image/png" }] },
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
          <NativeAppProvider>
            <FinanceProvider>
              <PersistentShell>{children}</PersistentShell>
            </FinanceProvider>
          </NativeAppProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
