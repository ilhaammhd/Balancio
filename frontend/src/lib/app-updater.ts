import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { flushVault } from "@/lib/on-device/ledger-db";

const GITHUB_RELEASE_API =
  "https://api.github.com/repos/ilhaammhd/Balancio/releases/tags/android-latest";
export const DIRECT_APK_URL =
  "https://github.com/ilhaammhd/Balancio/releases/download/android-latest/Balancio.apk";

export interface InstalledBuildInfo {
  buildNumber: number;
  versionLabel: string;
  commitSha: string;
  buildTimeIso: string;
  isLocalDev: boolean;
}

export interface RemoteReleaseInfo {
  versionLabel: string;
  remoteBuildNumber: number | null;
  remoteSha: string | null;
  publishedAtIso: string;
  sizeBytes: number;
  downloadUrl: string;
  updateAvailable: boolean;
}

export interface ApkDownloadProgress {
  status:
    | "downloading"
    | "downloaded"
    | "downloaded_to_system"
    | "installer_launched"
    | "permission_required";
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

interface NativeInAppUpdaterPlugin {
  setScreenShield(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  downloadAndInstall(options: {
    url: string;
  }): Promise<{
    status: "downloaded_to_system" | "installer_launched" | "permission_required";
    fileName?: string;
    fileReady: boolean;
  }>;
  installDownloadedApk(): Promise<{
    status: "downloaded_to_system" | "installer_launched" | "permission_required";
    fileReady: boolean;
  }>;
  addListener(
    eventName: "downloadProgress",
    listenerFunc: (progress: ApkDownloadProgress) => void,
  ): Promise<PluginListenerHandle>;
}

const InAppUpdater = registerPlugin<NativeInAppUpdaterPlugin>("InAppUpdater");

export async function syncNativeScreenShield(enabled: boolean): Promise<void> {
  if (!hasNativeInAppUpdater()) return;
  try {
    await InAppUpdater.setScreenShield({ enabled });
  } catch {
    // ignore on older builds
  }
}

export function hasNativeInAppUpdater(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.isPluginAvailable("InAppUpdater")
    );
  } catch {
    return false;
  }
}

export function getInstalledBuildInfo(): InstalledBuildInfo {
  const rawNum = Number.parseInt(
    process.env.NEXT_PUBLIC_BUILD_NUMBER || "0",
    10,
  );
  const buildNumber = Number.isFinite(rawNum) && rawNum > 0 ? rawNum : 0;
  const commitSha = (process.env.NEXT_PUBLIC_BUILD_SHA || "local").slice(0, 7);
  const buildTimeIso =
    process.env.NEXT_PUBLIC_BUILD_TIME || new Date().toISOString();
  const isLocalDev = buildNumber === 0 && commitSha === "local";

  return {
    buildNumber,
    versionLabel: buildNumber > 0 ? `v1.0.${buildNumber}` : "v1.0 (Local)",
    commitSha,
    buildTimeIso,
    isLocalDev,
  };
}

/**
 * Reads the exact installed APK version from Android PackageManager via
 * `@capacitor/app` (falling back to build-time env metadata on web).
 */
export async function resolveInstalledBuildInfo(): Promise<InstalledBuildInfo> {
  const base = getInstalledBuildInfo();
  if (typeof window === "undefined" || !Capacitor.isNativePlatform()) {
    return base;
  }
  try {
    const { App } = await import("@capacitor/app");
    const info = await App.getInfo();
    // build.gradle sets versionCode = 100 + GITHUB_RUN_NUMBER, versionName = "1.0.<run>"
    const codeNum = Number.parseInt(info.build || "0", 10);
    const fromCode = codeNum > 100 ? codeNum - 100 : 0;
    const verMatch = (info.version || "").match(/1\.0\.(\d+)/);
    const fromVer = verMatch ? Number.parseInt(verMatch[1], 10) : 0;
    const resolvedNum = Math.max(base.buildNumber, fromCode, fromVer);
    if (resolvedNum > 0) {
      return {
        ...base,
        buildNumber: resolvedNum,
        versionLabel: `v1.0.${resolvedNum}`,
        isLocalDev: false,
      };
    }
  } catch {
    // fallback to compile-time build info
  }
  return base;
}

export async function checkLatestApkRelease(): Promise<RemoteReleaseInfo> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error(
      "You are offline. Turn on Wi-Fi or mobile data to check for app updates.",
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    const res = await fetch(GITHUB_RELEASE_API, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Could not reach update server (HTTP ${res.status}).`);
    }

    const data = (await res.json()) as {
      body?: string;
      published_at?: string;
      updated_at?: string;
      assets?: Array<{
        name?: string;
        size?: number;
        updated_at?: string;
        browser_download_url?: string;
      }>;
    };

    const apkAsset =
      data.assets?.find((a) => a.name === "Balancio.apk") || data.assets?.[0];
    const body = data.body || "";

    const buildMatch = body.match(/Build:\s*#(\d+)/i);
    const shaMatch = body.match(/Commit:\s*`?([0-9a-f]{7,40})`?/i);

    const remoteBuildNumber = buildMatch
      ? Number.parseInt(buildMatch[1], 10)
      : null;
    const remoteSha = shaMatch ? shaMatch[1].slice(0, 7) : null;
    const publishedAtIso =
      apkAsset?.updated_at ||
      data.updated_at ||
      data.published_at ||
      new Date().toISOString();
    const sizeBytes = apkAsset?.size || 6_070_000;
    const downloadUrl = apkAsset?.browser_download_url || DIRECT_APK_URL;

    const installed = await resolveInstalledBuildInfo();

    let updateAvailable = false;
    if (installed.buildNumber > 0 && remoteBuildNumber !== null) {
      updateAvailable = remoteBuildNumber > installed.buildNumber;
    } else if (!installed.isLocalDev && remoteSha) {
      updateAvailable = remoteSha !== installed.commitSha;
    } else if (!installed.isLocalDev) {
      const remoteTs = Date.parse(publishedAtIso);
      const localTs = Date.parse(installed.buildTimeIso);
      if (Number.isFinite(remoteTs) && Number.isFinite(localTs)) {
        updateAvailable = remoteTs > localTs + 90_000;
      }
    }

    const versionLabel =
      remoteBuildNumber !== null
        ? `v1.0.${remoteBuildNumber}`
        : remoteSha
          ? `Latest (${remoteSha})`
          : "Latest APK";

    return {
      versionLabel,
      remoteBuildNumber,
      remoteSha,
      publishedAtIso,
      sizeBytes,
      downloadUrl,
      updateAvailable,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(
        "Update check timed out. Check your connection and try again.",
      );
    }
    throw err instanceof Error
      ? err
      : new Error("Failed to check for updates.");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Downloads the latest APK directly inside Balancio (zero browser / zero GitHub
 * page) and opens Android's native system Package Installer dialog.
 * Falls back to a hidden direct file download only on web / legacy builds.
 */
export async function performInAppApkUpdate(
  url: string = DIRECT_APK_URL,
  onProgress?: (progress: ApkDownloadProgress) => void,
): Promise<{
  mode: "native_installer" | "browser_fallback";
  status:
    | "downloaded_to_system"
    | "installer_launched"
    | "permission_required"
    | "downloaded";
}> {
  flushVault();
  if (typeof window === "undefined") {
    return { mode: "browser_fallback", status: "downloaded" };
  }
  const sep = url.includes("?") ? "&" : "?";
  const bustedUrl = `${url}${sep}v=${Date.now()}`;

  if (hasNativeInAppUpdater()) {
    let handle: PluginListenerHandle | null = null;
    try {
      if (onProgress) {
        handle = await InAppUpdater.addListener("downloadProgress", onProgress);
      }
      const res = await InAppUpdater.downloadAndInstall({ url: bustedUrl });
      return { mode: "native_installer", status: res.status };
    } finally {
      if (handle) {
        await handle.remove();
      }
    }
  }

  // Fallback for desktop simulator or legacy APK installed before native updater
  const a = document.createElement("a");
  a.href = bustedUrl;
  a.download = "Balancio.apk";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
  return { mode: "browser_fallback", status: "downloaded" };
}

export async function installCachedApkUpdate(): Promise<{
  status:
    | "downloaded_to_system"
    | "installer_launched"
    | "permission_required";
}> {
  flushVault();
  const res = await InAppUpdater.installDownloadedApk();
  return { status: res.status };
}
