"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";

function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as Window & {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  return Boolean(win.Capacitor?.isNativePlatform?.());
}

/**
 * Native Android integration for the Balancio APK:
 * - Clears any stale service worker / cache left by old web builds
 * - Handles the hardware back button
 * - Keeps the Android status bar in sync with the app theme
 */
export function NativeAppProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const routerRef = React.useRef(router);
  routerRef.current = router;
  const { resolvedTheme } = useTheme();

  React.useEffect(() => {
    if (!isNativeApp()) return;

    // The APK ships its assets locally; a leftover service worker would keep
    // serving stale cached chunks after an app update.
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => regs.forEach((r) => void r.unregister()))
        .catch(() => undefined);
    }
    if ("caches" in window) {
      void caches
        .keys()
        .then((keys) => keys.forEach((k) => void caches.delete(k)))
        .catch(() => undefined);
    }

    let cancelled = false;
    let backHandle: { remove: () => Promise<void> } | undefined;
    void import("@capacitor/app")
      .then(async ({ App }) => {
        const handle = await App.addListener("backButton", ({ canGoBack }) => {
          if (window.location.pathname === "/") {
            void App.exitApp();
          } else if (canGoBack) {
            window.history.back();
          } else {
            routerRef.current.replace("/");
          }
        });
        // If the effect was cleaned up before the import resolved, drop it
        // immediately so listeners never stack up.
        if (cancelled) void handle.remove();
        else backHandle = handle;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      void backHandle?.remove();
    };
  }, []);

  React.useEffect(() => {
    if (!resolvedTheme || !isNativeApp()) return;
    const isDark = resolvedTheme === "dark";
    void import("@capacitor/status-bar")
      .then(async ({ StatusBar, Style }) => {
        await StatusBar.setBackgroundColor({
          color: isDark ? "#080808" : "#F6F7F4",
        }).catch(() => undefined);
        // Style.Dark = light icons (for dark backgrounds); Style.Light = dark icons.
        await StatusBar.setStyle({
          style: isDark ? Style.Dark : Style.Light,
        }).catch(() => undefined);
      })
      .catch(() => undefined);
  }, [resolvedTheme]);

  return <>{children}</>;
}
