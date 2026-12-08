"use client";

import Link from "next/link";
import { WifiOff } from "lucide-react";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";

export default function OfflinePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-6 text-center text-foreground">
      <div className="liquid-glass max-w-sm space-y-4 rounded-2xl p-6">
        <div className="flex items-center justify-center">
          <BrandLogo size="lg" />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-muted-foreground">
            <WifiOff className="h-3.5 w-3.5" />
            <span>Balancio Mobile</span>
          </div>
          <h1 className="text-lg font-semibold tracking-tight">
            You&apos;re currently offline
          </h1>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Connect to Wi-Fi or mobile data to sync your live ledger, budgets,
            and AI Accountant insights.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2 pt-1">
          <Button size="sm" onClick={() => window.location.reload()}>
            Retry Connection
          </Button>
          <Link href="/">
            <Button variant="outline" size="sm">
              Home
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
