"use client";

import * as React from "react";
import Link from "next/link";
import {
  Calculator,
  CalendarRange,
  CheckCircle2,
  ChevronRight,
  Download,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { api, getBackupStatus } from "@/lib/api";
import type { DashboardData } from "@/lib/types";
import { cn, formatCurrency } from "@/lib/utils";

export function WeeklyDigestAndDecisionCards({
  dashboard,
  hideBalance = false,
}: {
  dashboard: DashboardData;
  hideBalance?: boolean;
}) {
  const { showToast } = useFinance();
  const snap = dashboard.snapshot;
  const currency = snap.currency_code || "INR";

  const [backupInfo, setBackupInfo] = React.useState<{
    lastBackupIso: string | null;
    daysSinceBackup: number | null;
  }>({ lastBackupIso: null, daysSinceBackup: null });
  const [backingUp, setBackingUp] = React.useState(false);

  React.useEffect(() => {
    const refresh = () => setBackupInfo(getBackupStatus());
    refresh();
    window.addEventListener("balancio:backup-updated", refresh);
    return () => window.removeEventListener("balancio:backup-updated", refresh);
  }, []);

  async function handleQuickBackup() {
    setBackingUp(true);
    try {
      await api.downloadFullBackupJson();
      setBackupInfo(getBackupStatus());
      showToast("Full ledger backup saved.");
    } catch {
      showToast("Backup cancelled or could not be saved.");
    } finally {
      setBackingUp(false);
    }
  }

  const weeklySpent = Math.max(
    0,
    Number.parseFloat(snap.weekly_expenses || "0") || 0,
  );
  const dailySafe = Math.max(
    0,
    Number.parseFloat(snap.daily_safe_to_spend || "0") || 0,
  );
  const safeWeeklyPace = dailySafe * 7;
  const underPace = safeWeeklyPace <= 0 || weeklySpent <= safeWeeklyPace;
  const topCat = snap.category_breakdown?.[0];

  const needsBackup =
    dashboard.has_real_records &&
    (backupInfo.daysSinceBackup === null || backupInfo.daysSinceBackup >= 7);

  const backupLabel =
    backupInfo.daysSinceBackup === null
      ? "Not backed up yet"
      : backupInfo.daysSinceBackup === 0
        ? "Backed up today"
        : `Backed up ${backupInfo.daysSinceBackup}d ago`;

  const peerLent = Math.max(
    0,
    Number.parseFloat(snap.peer_lent_total || "0") || 0,
  );
  const peerBorrowed = Math.max(
    0,
    Number.parseFloat(snap.peer_borrowed_total || "0") || 0,
  );
  const hasPeerActivity = peerLent > 0 || peerBorrowed > 0;

  const liquidCash = Math.max(
    0,
    Number.parseFloat(snap.liquid_cash_balance || snap.available_balance || "0") ||
      0,
  );
  const cardDue = Math.max(
    0,
    Number.parseFloat(snap.credit_card_due_total || "0") || 0,
  );

  return (
    <div className="space-y-3">
      {/* 1-Tap Multi-Account Wallets (Bank + Cash + Credit Card) Card */}
      <Link
        href="/wallets"
        className="solid-surface flex items-center gap-3 rounded-2xl p-3.5 transition-colors hover:bg-secondary/45"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0E3B2E] text-white dark:bg-white dark:text-black">
          <Wallet className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-foreground">
            Wallets: Bank, Cash &amp; Credit Card
          </p>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {hideBalance
              ? "Bank + Cash •••• • Card Due ••••"
              : `Bank + Cash ${formatCurrency(liquidCash, currency)} • Card Due ${formatCurrency(cardDue, currency)}`}
          </p>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
      </Link>

      {/* 1-Tap Lend, Borrow & Split Bills Card */}
      <Link
        href="/splits"
        className="solid-surface flex items-center gap-3 rounded-2xl p-3.5 transition-colors hover:bg-secondary/45"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0E3B2E] text-white dark:bg-white dark:text-black">
          <Users className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-foreground">
            Lend, Borrow &amp; Split Bills
          </p>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {hasPeerActivity
              ? hideBalance
                ? "Active friend balances ••••"
                : `Owes you ${formatCurrency(peerLent, currency)} • You owe ${formatCurrency(peerBorrowed, currency)}`
              : "Split group dinners, trips & friend IOUs"}
          </p>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
      </Link>

      {/* 1-Tap Purchase & EMI Simulator Card */}
      <Link
        href="/simulator"
        className="solid-surface flex items-center gap-3 rounded-2xl p-3.5 transition-colors hover:bg-secondary/45"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0E3B2E] text-white dark:bg-white dark:text-black">
          <Calculator className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-foreground">
            Can I Afford This? &amp; EMI Simulator
          </p>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            Test any purchase or monthly EMI first
          </p>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
      </Link>

      {/* Auto Weekly Money Digest + 1-Tap Backup Shield */}
      <div className="solid-surface space-y-3 rounded-3xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-secondary text-foreground">
              <CalendarRange className="h-3.5 w-3.5" />
            </span>
            <div>
              <h2 className="text-xs font-bold tracking-tight text-foreground">
                Weekly Money Digest
              </h2>
              <p className="text-[10px] text-muted-foreground">
                Last 7 days vs safe weekly pace
              </p>
            </div>
          </div>

          <span
            className={cn(
              "rounded-full px-2.5 py-0.5 text-[10px] font-semibold",
              underPace
                ? "bg-[#E6EFE9] text-[#0E3B2E] dark:bg-neutral-800 dark:text-white"
                : "bg-amber-100 text-amber-800 dark:bg-neutral-800 dark:text-white",
            )}
          >
            {underPace ? "On Pace" : "Above Pace"}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-2xl border border-border bg-secondary/35 p-2.5">
            <p className="text-[10px] text-muted-foreground">7-Day Spending</p>
            <p className="mt-0.5 truncate font-mono text-xs font-bold tabular-nums text-foreground">
              {hideBalance ? "••••" : formatCurrency(weeklySpent, currency)}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
              Safe 7d:{" "}
              {hideBalance ? "••••" : formatCurrency(safeWeeklyPace, currency)}
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-secondary/35 p-2.5">
            <p className="text-[10px] text-muted-foreground">
              {topCat ? "Top Category" : "10% Savings Rate"}
            </p>
            <p className="mt-0.5 truncate text-xs font-bold text-foreground">
              {topCat ? topCat.category_name : `${snap.savings_rate_pct}% saved`}
            </p>
            <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
              {topCat
                ? `${hideBalance ? "••••" : formatCurrency(topCat.amount, currency)} (${topCat.share_pct}%)`
                : "10% monthly goal"}
            </p>
          </div>
        </div>

        {/* Smart On-Phone Backup Shield Row */}
        <div
          className={cn(
            "flex items-center justify-between gap-2 rounded-2xl border px-3 py-2",
            needsBackup
              ? "border-amber-500/35 bg-amber-500/10 dark:border-white/20 dark:bg-neutral-900"
              : "border-border bg-secondary/35",
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            {needsBackup ? (
              <ShieldCheck className="h-4 w-4 shrink-0 text-amber-700 dark:text-white" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D] dark:text-white" />
            )}
            <div className="min-w-0">
              <p className="truncate text-[11px] font-semibold text-foreground">
                {needsBackup ? "Weekly Backup Recommended" : "On-Phone Vault Shield"}
              </p>
              <p className="truncate text-[10px] text-muted-foreground">
                {backupLabel}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={backingUp}
            onClick={() => void handleQuickBackup()}
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#0E3B2E] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 dark:bg-white dark:text-black"
          >
            <Download className="h-3 w-3" />
            <span>{backingUp ? "Saving..." : "Backup"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
