"use client";

import * as React from "react";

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

  React.useEffect(() => {
    if (typeof window === "undefined") return;

    // Register service worker for offline shell (only on http/https origins)
    if (
      "serviceWorker" in navigator &&
      (window.location.protocol === "https:" ||
        window.location.protocol === "http:")
    ) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .catch(() => undefined);
    }

    // Configure native Android StatusBar & Hardware Back Button when running inside Capacitor APK
    const win = window as Window & { Capacitor?: { isNativePlatform?: () => boolean } };
    let removeBackListener: (() => void) | undefined;
    if (win.Capacitor?.isNativePlatform?.()) {
      void import("@capacitor/status-bar")
        .then(async ({ StatusBar, Style }) => {
          await StatusBar.setBackgroundColor({ color: "#F6F7F4" }).catch(() => undefined);
          await StatusBar.setStyle({ style: Style.Light }).catch(() => undefined);
        })
        .catch(() => undefined);

      void import("@capacitor/app")
        .then(async ({ App }) => {
          const handle = await App.addListener("backButton", ({ canGoBack }) => {
            if (window.location.pathname !== "/" && canGoBack) {
              window.history.back();
            } else if (window.location.pathname !== "/") {
              window.location.href = "/";
            } else {
              void App.exitApp();
            }
          });
          removeBackListener = () => {
            void handle.remove();
          };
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
      removeBackListener?.();
      mediaQuery.removeEventListener("change", checkStandalone);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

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
