"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

interface PwaContextValue {
  isStandalone: boolean;
  isIos: boolean;
  canInstallNative: boolean;
  promptInstall: () => Promise<boolean>;
}

const PwaContext = React.createContext<PwaContextValue>({
  isStandalone: false,
  isIos: false,
  canInstallNative: false,
  promptInstall: async () => false,
});

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] =
    React.useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = React.useState(false);
  const [isIos, setIsIos] = React.useState(false);
  const router = useRouter();
  const routerRef = React.useRef(router);
  routerRef.current = router;
  const { resolvedTheme } = useTheme();

  React.useEffect(() => {
    if (typeof window === "undefined") return;

    const win = window as Window & { Capacitor?: { isNativePlatform?: () => boolean } };
    const isNative = Boolean(win.Capacitor?.isNativePlatform?.());

    if ("serviceWorker" in navigator) {
      if (isNative) {
        // The APK already ships its assets locally. A service worker inside the
        // WebView would keep serving stale cached chunks after an app update.
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => regs.forEach((r) => void r.unregister()))
          .catch(() => undefined);
        if ("caches" in window) {
          void caches
            .keys()
            .then((keys) => keys.forEach((k) => void caches.delete(k)))
            .catch(() => undefined);
        }
      } else if (
        window.location.protocol === "https:" ||
        window.location.protocol === "http:"
      ) {
        navigator.serviceWorker
          .register("/sw.js", { scope: "/" })
          .catch(() => undefined);
      }
    }

    // Native Android hardware back button (Capacitor APK only).
    let cancelled = false;
    let backHandle: { remove: () => Promise<void> } | undefined;
    if (isNative) {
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
    }

    const ua = window.navigator.userAgent || "";
    const iosDevice =
      /iPad|iPhone|iPod/.test(ua) ||
      (window.navigator.platform === "MacIntel" &&
        window.navigator.maxTouchPoints > 1);
    setIsIos(iosDevice);

    const mediaQuery = window.matchMedia("(display-mode: standalone)");
    const checkStandalone = () => {
      const navStandalone = Boolean(
        (window.navigator as Navigator & { standalone?: boolean }).standalone,
      );
      setIsStandalone(mediaQuery.matches || navStandalone);
    };
    checkStandalone();

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
    };

    mediaQuery.addEventListener("change", checkStandalone);
    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      cancelled = true;
      void backHandle?.remove();
      mediaQuery.removeEventListener("change", checkStandalone);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  // Keep the native Android status bar in sync with the active app theme.
  React.useEffect(() => {
    if (typeof window === "undefined" || !resolvedTheme) return;
    const win = window as Window & { Capacitor?: { isNativePlatform?: () => boolean } };
    if (!win.Capacitor?.isNativePlatform?.()) return;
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

  const promptInstall = React.useCallback(async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  const value = React.useMemo<PwaContextValue>(
    () => ({
      isStandalone,
      isIos,
      canInstallNative: Boolean(deferredPrompt) && !isStandalone,
      promptInstall,
    }),
    [isStandalone, isIos, deferredPrompt, promptInstall],
  );

  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}

export function usePwa() {
  return React.useContext(PwaContext);
}
