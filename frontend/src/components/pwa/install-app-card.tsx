"use client";

import * as React from "react";
import { CheckCircle2, Download, Share } from "lucide-react";
import { usePwa } from "@/components/pwa/pwa-provider";
import { Badge } from "@/components/ui/badge";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function InstallAppCard() {
  const { isStandalone, isIos, canInstallNative, promptInstall } = usePwa();
  const [installing, setInstalling] = React.useState(false);

  async function handleInstall() {
    setInstalling(true);
    try {
      await promptInstall();
    } finally {
      setInstalling(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2.5 text-sm">
            <BrandLogo size="xs" />
            <span>Mobile App (iPhone &amp; Android)</span>
          </CardTitle>
          <Badge variant={isStandalone ? "default" : "outline"}>
            {isStandalone ? "Installed App" : "PWA Ready"}
          </Badge>
        </div>
        <CardDescription>
          Install Balancio on your phone home screen for full-screen standalone
          access ($0/month).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        {isStandalone ? (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-background/60 p-3 text-foreground">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
            <span>
              Running in full-screen standalone app mode on this device.
            </span>
          </div>
        ) : (
          <>
            {canInstallNative && (
              <Button
                size="sm"
                className="w-full gap-1.5"
                disabled={installing}
                onClick={() => void handleInstall()}
              >
                <Download className="h-3.5 w-3.5" />
                {installing ? "Opening Installer..." : "Install Balancio App"}
              </Button>
            )}

            <div className="space-y-2 rounded-xl border border-border bg-background/50 p-3 leading-relaxed text-muted-foreground">
              {isIos ? (
                <p className="flex items-start gap-2">
                  <Share className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" />
                  <span>
                    <strong className="text-foreground">iPhone / iPad (Safari):</strong>{" "}
                    Tap the <strong>Share</strong> button at the bottom of Safari,
                    then tap <strong>Add to Home Screen</strong>.
                  </span>
                </p>
              ) : (
                <>
                  <p>
                    <strong className="text-foreground">Android (Chrome):</strong>{" "}
                    Tap <strong>Install Balancio App</strong> above (or the{" "}
                    <strong>⋮</strong> browser menu &rarr;{" "}
                    <strong>Install app / Add to Home screen</strong>).
                  </p>
                  <p>
                    <strong className="text-foreground">iPhone (Safari):</strong>{" "}
                    Open your deployed HTTPS URL in Safari &rarr; tap{" "}
                    <strong>Share</strong> &rarr; <strong>Add to Home Screen</strong>.
                  </p>
                </>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
