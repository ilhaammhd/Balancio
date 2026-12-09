"use client";

import * as React from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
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
import { api } from "@/lib/api";
import {
  DIRECT_APK_URL,
  checkLatestApkRelease,
  getInstalledBuildInfo,
  triggerApkDownload,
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
  const installed = React.useMemo(() => getInstalledBuildInfo(), []);

  const [checking, setChecking] = React.useState(false);
  const [backingUpAndUpdating, setBackingUpAndUpdating] = React.useState(false);
  const [release, setRelease] = React.useState<RemoteReleaseInfo | null>(null);
  const [error, setError] = React.useState<string | null>(null);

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
              ? `New update ready (${info.versionLabel})!`
              : `You're on the latest build (${info.versionLabel}).`,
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

  function handleDirectUpdate() {
    triggerApkDownload(release?.downloadUrl || DIRECT_APK_URL);
    showToast("Downloading latest Balancio.apk — tap Install/Update when ready.");
  }

  async function handleBackupThenUpdate() {
    setBackingUpAndUpdating(true);
    try {
      await api.downloadFullBackupJson();
      triggerApkDownload(release?.downloadUrl || DIRECT_APK_URL);
      showToast("Backup saved — downloading latest Balancio.apk now.");
    } catch {
      triggerApkDownload(release?.downloadUrl || DIRECT_APK_URL);
    } finally {
      setBackingUpAndUpdating(false);
    }
  }

  const hasNewUpdate = Boolean(release?.updateAvailable);

  return (
    <Card id="app-update-card">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Smartphone className="h-4 w-4 text-foreground" />
            <span>App Version &amp; Update</span>
          </CardTitle>
          {checking ? (
            <Badge variant="outline" className="gap-1 text-[10px]">
              <RefreshCw className="h-3 w-3 animate-spin" />
              <span>Checking...</span>
            </Badge>
          ) : hasNewUpdate ? (
            <Badge variant="default" className="text-[10px]">
              Update Available
            </Badge>
          ) : release ? (
            <Badge variant="outline" className="gap-1 text-[10px]">
              <CheckCircle2 className="h-3 w-3" />
              <span>Up to Date</span>
            </Badge>
          ) : null}
        </div>
        <CardDescription>
          Check for new features and update Balancio directly without hunting for links.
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
            <p className="text-[10px] text-muted-foreground">Latest APK</p>
            <p className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground">
              {release ? release.versionLabel : checking ? "Checking..." : "Tap Check"}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
              {release
                ? `${formatSizeMb(release.sizeBytes)} • ${formatUpdatedAgo(release.publishedAtIso)}`
                : "GitHub Release"}
            </p>
          </div>
        </div>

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
            disabled={checking}
            className="h-10 gap-1.5 rounded-[12px] text-xs"
            onClick={() => void runCheck(true)}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
            <span>{checking ? "Checking..." : "Check Update"}</span>
          </Button>

          <Button
            type="button"
            size="sm"
            className="h-10 gap-1.5 rounded-[12px] text-xs"
            onClick={handleDirectUpdate}
          >
            <ArrowDownToLine className="h-3.5 w-3.5" />
            <span>{hasNewUpdate ? "Update Now" : "Download APK"}</span>
          </Button>
        </div>

        <button
          type="button"
          disabled={backingUpAndUpdating}
          onClick={() => void handleBackupThenUpdate()}
          className="flex w-full items-center justify-center gap-1.5 rounded-[12px] border border-border bg-secondary/45 px-3 py-2 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          <span>
            {backingUpAndUpdating
              ? "Saving backup & opening APK..."
              : "Backup + Download Latest APK"}
          </span>
        </button>
      </CardContent>
    </Card>
  );
}
