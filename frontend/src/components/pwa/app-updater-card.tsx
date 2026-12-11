"use client";

import * as React from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { api } from "@/lib/api";
import {
  DIRECT_APK_URL,
  checkLatestApkRelease,
  getInstalledBuildInfo,
  hasNativeInAppUpdater,
  installCachedApkUpdate,
  performInAppApkUpdate,
  resolveInstalledBuildInfo,
  type ApkDownloadProgress,
  type RemoteReleaseInfo,
} from "@/lib/app-updater";

function formatSizeMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatUpdatedAgo(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "Recently";
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (mins < 2) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function AppUpdaterCard({
  autoCheck = true,
  triggerCheckCounter = 0,
}: {
  autoCheck?: boolean;
  triggerCheckCounter?: number;
}) {
  const { showToast } = useFinance();
  const [installed, setInstalled] = React.useState(() =>
    getInstalledBuildInfo(),
  );
  const [nativeUpdaterReady, setNativeUpdaterReady] = React.useState(false);

  const [checking, setChecking] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);
  const [backingUpAndUpdating, setBackingUpAndUpdating] = React.useState(false);
  const [progress, setProgress] = React.useState<ApkDownloadProgress | null>(
    null,
  );
  const [cachedReadyToInstall, setCachedReadyToInstall] = React.useState(false);
  const [release, setRelease] = React.useState<RemoteReleaseInfo | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setNativeUpdaterReady(hasNativeInAppUpdater());
    void resolveInstalledBuildInfo().then(setInstalled);
  }, []);

  const runCheck = React.useCallback(
    async (notifyWithToast = false) => {
      setChecking(true);
      setError(null);
      try {
        const info = await checkLatestApkRelease();
        setRelease(info);
        if (notifyWithToast) {
          showToast(
            info.updateAvailable
              ? `New update available (${info.versionLabel})!`
              : "No update — your app is up to date.",
          );
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Could not check for updates.";
        setError(msg);
        if (notifyWithToast) showToast(msg);
      } finally {
        setChecking(false);
      }
    },
    [showToast],
  );

  React.useEffect(() => {
    if (autoCheck) {
      void runCheck(false);
    }
  }, [autoCheck, runCheck]);

  React.useEffect(() => {
    if (triggerCheckCounter > 0) {
      void runCheck(true);
    }
  }, [triggerCheckCounter, runCheck]);

  async function runInAppDownload() {
    if (!release?.updateAvailable) {
      showToast("No update — your app is already up to date.");
      return;
    }
    setDownloading(true);
    setError(null);
    setProgress({
      status: "downloading",
      percent: 0,
      downloadedBytes: 0,
      totalBytes: release?.sizeBytes || 6_100_000,
    });
    try {
      const res = await performInAppApkUpdate(
        release?.downloadUrl || DIRECT_APK_URL,
        (p) => setProgress(p),
      );
      if (res.mode === "native_installer") {
        setCachedReadyToInstall(true);
        if (res.status === "permission_required") {
          showToast(
            "Enable 'Allow from Balancio' once — the update installer will open automatically.",
          );
        } else {
          showToast("Update downloaded — tap Update on Android's installer dialog.");
        }
      } else {
        showToast("Downloading latest Balancio.apk...");
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "In-app update download failed.";
      setError(msg);
      showToast(msg);
    } finally {
      setDownloading(false);
    }
  }

  async function handleBackupThenUpdate() {
    if (!release?.updateAvailable) return;
    setBackingUpAndUpdating(true);
    try {
      await api.downloadFullBackupJson();
    } catch {
      // Proceed to update even if user dismissed share dialog
    } finally {
      setBackingUpAndUpdating(false);
    }
    await runInAppDownload();
  }

  async function handleInstallCached() {
    try {
      const res = await installCachedApkUpdate();
      if (res.status === "permission_required") {
        showToast("Allow installs from Balancio in Settings to finish updating.");
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not open package installer.";
      setError(msg);
      showToast(msg);
    }
  }

  const hasNewUpdate = Boolean(release?.updateAvailable);
  const isUpToDate = Boolean(release && !release.updateAvailable);
  const pct =
    progress && progress.percent >= 0 ? Math.min(100, progress.percent) : 0;

  return (
    <Card id="app-update-card">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Smartphone className="h-4 w-4 text-foreground" />
            <span>App Version &amp; In-App Update</span>
          </CardTitle>
          {downloading ? (
            <Badge variant="default" className="gap-1 text-[10px]">
              <RefreshCw className="h-3 w-3 animate-spin" />
              <span>{pct > 0 ? `${pct}%` : "Downloading"}</span>
            </Badge>
          ) : checking ? (
            <Badge variant="outline" className="gap-1 text-[10px]">
              <RefreshCw className="h-3 w-3 animate-spin" />
              <span>Checking...</span>
            </Badge>
          ) : hasNewUpdate ? (
            <Badge variant="default" className="text-[10px]">
              Update Available
            </Badge>
          ) : isUpToDate ? (
            <Badge variant="outline" className="gap-1 text-[10px]">
              <CheckCircle2 className="h-3 w-3" />
              <span>Up to Date</span>
            </Badge>
          ) : null}
        </div>
        <CardDescription>
          {nativeUpdaterReady
            ? "Checks for new builds and installs updates directly inside Balancio."
            : "Check whether a newer Balancio update is available."}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3 text-xs">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-[12px] border border-border bg-secondary/35 p-2.5">
            <p className="text-[10px] text-muted-foreground">Installed Build</p>
            <p className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground">
              {installed.versionLabel}
            </p>
            <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
              Commit: {installed.commitSha}
            </p>
          </div>

          <div className="rounded-[12px] border border-border bg-secondary/35 p-2.5">
            <p className="text-[10px] text-muted-foreground">Latest Build</p>
            <p className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground">
              {release ? release.versionLabel : checking ? "Checking..." : "Tap Check"}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
              {release
                ? `${formatSizeMb(release.sizeBytes)} • ${formatUpdatedAgo(release.publishedAtIso)}`
                : "In-App Direct OTA"}
            </p>
          </div>
        </div>

        {/* Clear Up-To-Date vs Update-Available Status Banner */}
        {isUpToDate && !downloading && (
          <div className="flex items-center gap-2.5 rounded-[12px] border border-border bg-[#E6EFE9] px-3 py-2.5 text-[#0E3B2E] dark:border-white/15 dark:bg-neutral-900 dark:text-white">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold">
                No update — your app is up to date
              </p>
              <p className="truncate text-[10px] opacity-80">
                You are already running the latest version ({release?.versionLabel}).
              </p>
            </div>
          </div>
        )}

        {hasNewUpdate && !downloading && (
          <div className="flex items-center gap-2.5 rounded-[12px] border border-primary/30 bg-primary/10 px-3 py-2.5 text-foreground">
            <ArrowDownToLine className="h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="text-xs font-semibold">
                New update {release?.versionLabel} is available
              </p>
              <p className="truncate text-[10px] text-muted-foreground">
                Tap Update In-App below to install directly without losing data.
              </p>
            </div>
          </div>
        )}

        {/* Live In-App Download Progress Bar */}
        {(downloading || (progress && progress.percent === 100)) && progress && (
          <div className="space-y-1.5 rounded-[12px] border border-border bg-secondary/40 p-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-foreground">
                {downloading
                  ? "Downloading inside Balancio..."
                  : "Update package ready"}
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {progress.downloadedBytes > 0
                  ? `${formatSizeMb(progress.downloadedBytes)}${
                      progress.totalBytes > 0
                        ? ` / ${formatSizeMb(progress.totalBytes)}`
                        : ""
                    }`
                  : `${pct}%`}
              </span>
            </div>
            <Progress value={downloading ? Math.max(4, pct) : 100} className="h-2" />
          </div>
        )}

        {error && (
          <p className="rounded-[12px] border border-border bg-secondary/50 px-3 py-2 text-[11px] text-muted-foreground">
            {error}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={checking || downloading}
            className="h-10 gap-1.5 rounded-[12px] text-xs"
            onClick={() => void runCheck(true)}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
            <span>{checking ? "Checking..." : "Check Update"}</span>
          </Button>

          <Button
            type="button"
            size="sm"
            disabled={!hasNewUpdate || downloading || checking}
            className="h-10 gap-1.5 rounded-[12px] text-xs"
            onClick={() => void runInAppDownload()}
          >
            {isUpToDate ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Up to Date</span>
              </>
            ) : (
              <>
                <ArrowDownToLine className="h-3.5 w-3.5" />
                <span>
                  {downloading
                    ? pct > 0
                      ? `Updating ${pct}%`
                      : "Downloading..."
                    : hasNewUpdate
                      ? "Update In-App"
                      : "No Update"}
                </span>
              </>
            )}
          </Button>
        </div>

        {cachedReadyToInstall && !downloading && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 w-full gap-1.5 rounded-[12px] text-xs font-semibold"
            onClick={() => void handleInstallCached()}
          >
            <PackageCheck className="h-3.5 w-3.5" />
            <span>Open Android Installer Now</span>
          </Button>
        )}

        {hasNewUpdate && (
          <button
            type="button"
            disabled={backingUpAndUpdating || downloading}
            onClick={() => void handleBackupThenUpdate()}
            className="flex w-full items-center justify-center gap-1.5 rounded-[12px] border border-border bg-secondary/45 px-3 py-2 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>
              {backingUpAndUpdating
                ? "Saving backup first..."
                : "Backup Vault + Update In-App"}
            </span>
          </button>
        )}
      </CardContent>
    </Card>
  );
}
