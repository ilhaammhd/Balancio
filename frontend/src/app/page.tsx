"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  BarChart2,
  Bell,
  Briefcase,
  Car,
  Check,
  ChevronRight,
  CreditCard,
  Eye,
  EyeOff,
  HeartPulse,
  Home as HomeIcon,
  MoreHorizontal,
  Plus,
  Receipt,
  Repeat,
  Search,
  Send,
  ShoppingBag,
  Sprout,
  Utensils,
} from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import {
  NotificationsSheet,
  useNotificationsState,
} from "@/components/finance/notifications-panel";
import { WeeklyDigestAndDecisionCards } from "@/components/finance/weekly-digest-card";
import { AppShell, useMobileShell } from "@/components/layout/app-shell";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { Transaction } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

function greetingByHour(): string {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 17) return "Good afternoon";
  return "Good evening";
}

/**
 * The static export prerenders this page at build time, so the greeting must be
 * computed on the device after mount to avoid a hydration mismatch.
 */
function useGreeting(): string {
  const [greeting, setGreeting] = React.useState("Hello");
  React.useEffect(() => {
    setGreeting(greetingByHour());
  }, []);
  return greeting;
}

function splitMoneyParts(
  amountStr: string | number,
  symbol: string,
): { whole: string; decimals: string } {
  const num =
    typeof amountStr === "number"
      ? amountStr
      : Number.parseFloat(String(amountStr || "0")) || 0;
  const sign = num < 0 ? "-" : "";
  const abs = Math.abs(num);
  const fixed = abs.toFixed(2);
  const [intPart, decPart] = fixed.split(".");
  const formattedInt = Number(intPart).toLocaleString("en-IN");
  return {
    whole: `${sign}${symbol}${formattedInt}`,
    decimals: `.${decPart}`,
  };
}

function formatTxDate(isoDate: string): string {
  const clean = isoDate.slice(0, 10);
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  if (clean === todayIso) return "Today";
  const [y, m, d] = clean.split("-").map(Number);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${months[(m - 1) % 12]} ${d}, ${y}`;
}

function getCategoryAvatar(tx: Transaction): {
  bg: string;
  fg: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  if (tx.type === "income") {
    return {
      bg: "bg-[#DDF3E6] dark:bg-white/15",
      fg: "text-[#0E3B2E] dark:text-white",
      Icon: Briefcase,
    };
  }
  const cat = tx.category_name.toLowerCase();
  if (cat.includes("subscr") || cat.includes("netflix")) {
    return {
      bg: "bg-[#FEE2E2] dark:bg-neutral-800",
      fg: "text-[#DC2626] dark:text-neutral-200",
      Icon: Repeat,
    };
  }
  if (cat.includes("food") || cat.includes("grocer") || cat.includes("din")) {
    return {
      bg: "bg-[#DCFCE7] dark:bg-neutral-800",
      fg: "text-[#15803D] dark:text-neutral-200",
      Icon: Utensils,
    };
  }
  if (cat.includes("travel") || cat.includes("uber") || cat.includes("fuel")) {
    return {
      bg: "bg-[#FEF3C7] dark:bg-neutral-800",
      fg: "text-[#D97706] dark:text-neutral-200",
      Icon: Car,
    };
  }
  if (cat.includes("shop")) {
    return {
      bg: "bg-[#E0E7FF] dark:bg-neutral-800",
      fg: "text-[#4338CA] dark:text-neutral-200",
      Icon: ShoppingBag,
    };
  }
  if (cat.includes("rent") || cat.includes("home")) {
    return {
      bg: "bg-[#E0F2FE] dark:bg-neutral-800",
      fg: "text-[#0369A1] dark:text-neutral-200",
      Icon: HomeIcon,
    };
  }
  if (cat.includes("health") || cat.includes("medic")) {
    return {
      bg: "bg-[#CCFBF1] dark:bg-neutral-800",
      fg: "text-[#0F766E] dark:text-neutral-200",
      Icon: HeartPulse,
    };
  }
  return {
    bg: "bg-[#EEF2EE] dark:bg-neutral-800",
    fg: "text-[#0E3B2E] dark:text-neutral-200",
    Icon: CreditCard,
  };
}

function HomeContent() {
  const {
    dashboard,
    loading,
    error,
    refreshDashboard,
    notifyDataMutated,
    openTxModal,
    setOnboardingOpen,
    setAiOpen,
    showToast,
  } = useFinance();
  const { openDrawer, toggleSearch } = useMobileShell();
  const greeting = useGreeting();

  const [hideBalance, setHideBalance] = React.useState(false);
  const [payingId, setPayingId] = React.useState<string | null>(null);
  const [enablingDemo, setEnablingDemo] = React.useState(false);
  const [notificationsOpen, setNotificationsOpen] = React.useState(false);
  const { notifications, seenIds, unreadCount, markAllRead } =
    useNotificationsState(dashboard);

  async function handlePayCommitment(id: string) {
    setPayingId(id);
    try {
      await api.payCommitment(id, true);
      showToast("Bill marked paid — balance updated.");
      notifyDataMutated();
    } finally {
      setPayingId(null);
    }
  }

  async function handleEnableDemo() {
    setEnablingDemo(true);
    try {
      await api.toggleDemoMode(true);
      notifyDataMutated();
    } finally {
      setEnablingDemo(false);
    }
  }

  const profile = dashboard?.profile;
  const snap = dashboard?.snapshot;
  const currency = snap?.currency_code || "INR";
  const sym = snap?.currency_symbol || "₹";
  const topInsight = snap?.insights?.[0];
  const showWelcomeCover =
    dashboard && !dashboard.has_real_records && !profile?.demo_mode_enabled;

  const balanceParts = splitMoneyParts(snap?.available_balance || "0", sym);

  return (
    <div className="space-y-4 pt-1">
      {/* Top Greeting Bar Matching Mockup + Main Balancio Logo */}
      <div className="flex items-center justify-between gap-3 pt-[env(safe-area-inset-top)]">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandLogo size="sm" className="h-9 w-9 rounded-xl" />
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold tracking-tight text-foreground">
              {greeting}
              {profile?.full_name ? `, ${profile.full_name}` : ""}
            </h1>
            <p className="truncate text-[11px] text-muted-foreground">
              Let&apos;s build your brighter future
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 rounded-full border border-border bg-card px-1.5 py-1 shadow-sm">
          <button
            type="button"
            onClick={toggleSearch}
            aria-label="Search transactions"
            className="flex h-8 w-8 items-center justify-center rounded-full text-foreground transition-colors hover:bg-secondary"
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setNotificationsOpen(true)}
            aria-label="Open notifications"
            className="relative flex h-8 w-8 items-center justify-center rounded-full text-foreground transition-colors hover:bg-secondary"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-[#15803D] dark:bg-white" />
            )}
          </button>
        </div>
      </div>

      {/* Loading & Error States */}
      {loading && !dashboard && (
        <div className="space-y-3">
          <div className="h-40 animate-pulse rounded-3xl bg-secondary" />
          <div className="grid grid-cols-4 gap-2.5">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-16 animate-pulse rounded-2xl bg-secondary"
              />
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refreshDashboard()}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Screen 1 Mockup: "Your Money, Better Days" Welcome Hero (when brand-new) */}
      {showWelcomeCover && (
        <div className="forest-hero-card relative overflow-hidden rounded-3xl p-5">
          <div className="flex items-center justify-between text-[11px] text-white/75">
            <div className="flex items-center gap-2">
              <span className="font-mono">01 / 03</span>
              <div className="flex items-center gap-1">
                <span className="h-1 w-6 rounded-full bg-emerald-300 dark:bg-white" />
                <span className="h-1 w-4 rounded-full bg-white/25" />
                <span className="h-1 w-4 rounded-full bg-white/25" />
              </div>
            </div>
            <button
              type="button"
              disabled={enablingDemo}
              onClick={() => void handleEnableDemo()}
              className="font-medium text-emerald-200 underline hover:text-white dark:text-neutral-300"
            >
              {enablingDemo ? "Loading..." : "Try Demo"}
            </button>
          </div>

          <div className="mt-4 space-y-1.5">
            <h2 className="text-2xl font-bold leading-tight tracking-tight text-white">
              Your Money
              <br />
              <span className="text-[#C7EDD8] dark:text-neutral-300">
                Better Days
              </span>
            </h2>
            <p className="max-w-[260px] text-xs leading-relaxed text-white/80">
              Save 10% every month, track daily safe spending, and grow your
              wealth — all privately on your phone.
            </p>
          </div>

          <div className="mt-5 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setOnboardingOpen(true)}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-white px-4 py-3 text-xs font-semibold text-[#0E3B2E] shadow-md transition-transform active:scale-[0.99] dark:text-black"
            >
              <span>Get Started</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {snap && dashboard && (
        <>
          {/* Screen 2 Mockup: Total Balance Hero Card (Forest in Light, Pure Black in Dark) */}
          <div className="forest-hero-card relative overflow-hidden rounded-3xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-white/85">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-[11px] font-bold text-emerald-200 dark:text-white">
                  {sym}
                </span>
                <span>Total Balance</span>
                <button
                  type="button"
                  onClick={() => setHideBalance((v) => !v)}
                  aria-label={hideBalance ? "Show balance" : "Hide balance"}
                  className="rounded-full p-1 text-white/75 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {hideBalance ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              <Link
                href="/analytics"
                aria-label="Open Analytics"
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white/15 text-emerald-200 transition-colors hover:bg-white/25 dark:text-white"
              >
                <BarChart2 className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="mt-3 flex items-end justify-between gap-3">
              <div className="min-w-0">
                {hideBalance ? (
                  <p className="text-3xl font-bold tracking-wider text-white">
                    &bull;&bull;&bull;&bull;&bull;&bull;
                  </p>
                ) : (
                  <p className="truncate font-sans text-[32px] font-bold leading-none tracking-tight tabular-nums text-white">
                    {balanceParts.whole}
                    <span className="text-lg font-semibold text-white/75">
                      {balanceParts.decimals}
                    </span>
                  </p>
                )}
              </div>

              <div className="shrink-0 text-right">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/20 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-200 dark:bg-white/15 dark:text-white">
                  &#9650; {snap.savings_rate_pct}%
                </span>
                <p className="mt-1 text-[10px] text-white/70">savings rate</p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-white/15 pt-3 text-[11px] text-white/80">
              <span>
                Safe daily:{" "}
                <strong className="font-semibold tabular-nums text-emerald-200 dark:text-white">
                  {hideBalance
                    ? "••••"
                    : `${formatCurrency(snap.daily_safe_to_spend, currency)}/day`}
                </strong>
              </span>
              <span className="tabular-nums text-white/70">
                {snap.days_until_payday}d to payday
              </span>
            </div>
          </div>

          {/* 4 Squircle Quick-Action Tiles Matching Mockup */}
          <div className="grid grid-cols-4 gap-2.5">
            <button
              type="button"
              onClick={() => openTxModal("income")}
              className="flex flex-col items-center gap-1.5"
            >
              <span className="flex h-14 w-full items-center justify-center rounded-2xl bg-secondary text-foreground shadow-sm transition-transform active:scale-95">
                <Plus className="h-5 w-5 stroke-[2]" />
              </span>
              <span className="text-[11px] font-medium text-foreground">
                Add Money
              </span>
            </button>

            <button
              type="button"
              onClick={() => openTxModal("expense")}
              className="flex flex-col items-center gap-1.5"
            >
              <span className="flex h-14 w-full items-center justify-center rounded-2xl bg-secondary text-foreground shadow-sm transition-transform active:scale-95">
                <Send className="h-4 w-4 stroke-[2]" />
              </span>
              <span className="text-[11px] font-medium text-foreground">
                Spend
              </span>
            </button>

            <Link
              href="/budgets"
              className="flex flex-col items-center gap-1.5"
            >
              <span className="flex h-14 w-full items-center justify-center rounded-2xl bg-secondary text-foreground shadow-sm transition-transform active:scale-95">
                <ArrowLeftRight className="h-4 w-4 stroke-[2]" />
              </span>
              <span className="text-[11px] font-medium text-foreground">
                60/30/10
              </span>
            </Link>

            <button
              type="button"
              onClick={openDrawer}
              className="flex flex-col items-center gap-1.5"
            >
              <span className="flex h-14 w-full items-center justify-center rounded-2xl bg-secondary text-foreground shadow-sm transition-transform active:scale-95">
                <MoreHorizontal className="h-5 w-5 stroke-[2]" />
              </span>
              <span className="text-[11px] font-medium text-foreground">
                More
              </span>
            </button>
          </div>

          {/* Coaching Banner (Sage in Light Mode, Pure Monochrome in Dark Mode) */}
          <button
            type="button"
            onClick={() => setAiOpen(true)}
            className="flex w-full items-center gap-3 rounded-2xl bg-[#EAF2EC] p-3.5 text-left transition-colors hover:bg-[#E1ECE4] dark:border dark:border-white/15 dark:bg-[#141414] dark:hover:bg-[#1A1A1A]"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D3E7D9] text-[#0E3B2E] dark:bg-neutral-800 dark:text-white">
              <Sprout className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-foreground">
                {topInsight
                  ? topInsight.title
                  : "10% monthly savings rule active"}
              </p>
              <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                {topInsight
                  ? topInsight.detail
                  : "Tap to ask Balancio AI how to spend and invest this month."}
              </p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>

          {/* Smarter Decisions (Purchase & EMI Simulator) + Auto Weekly Digest & Backup Shield */}
          <WeeklyDigestAndDecisionCards
            dashboard={dashboard}
            hideBalance={hideBalance}
          />

          {/* Upcoming Bills Compact Card (only if unpaid bills exist) */}
          {dashboard.upcoming_commitments.length > 0 && (
            <div className="solid-surface rounded-3xl p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <p className="text-xs font-semibold text-foreground">
                  Upcoming Bills Reserved
                </p>
                <Link
                  href="/expenses"
                  className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
                >
                  Manage &rarr;
                </Link>
              </div>
              <div className="space-y-2.5">
                {dashboard.upcoming_commitments.slice(0, 2).map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-[#0E3B2E] dark:text-white">
                        <Receipt className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-foreground">
                          {c.title}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Due {formatTxDate(c.next_due_date)}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs font-semibold tabular-nums text-foreground">
                        {formatCurrency(c.amount, currency)}
                      </span>
                      <button
                        type="button"
                        disabled={payingId === c.id}
                        onClick={() => void handlePayCommitment(c.id)}
                        className="inline-flex h-7 items-center gap-1 rounded-full bg-[#0E3B2E] px-2.5 text-[10px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 dark:bg-white dark:text-black"
                      >
                        <Check className="h-3 w-3" />
                        <span>Pay</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent Transactions List Matching Mockup */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="text-sm font-bold tracking-tight text-foreground">
                Recent Transactions
              </h2>
              <Link
                href="/transactions"
                className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <span>See all</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            <div className="solid-surface rounded-3xl p-3.5">
              {dashboard.recent_transactions.length === 0 ? (
                <div className="flex items-center justify-between gap-3 py-2 text-xs text-muted-foreground">
                  <span>No transactions logged yet.</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openTxModal("expense")}
                  >
                    + Add First
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-border/60">
                  {dashboard.recent_transactions.slice(0, 6).map((tx) => {
                    const { bg, fg, Icon } = getCategoryAvatar(tx);
                    const isIncome = tx.type === "income";
                    return (
                      <div
                        key={tx.id}
                        className="flex items-center justify-between gap-3 py-3 first:pt-0.5 last:pb-0.5"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${bg} ${fg}`}
                          >
                            <Icon className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-semibold text-foreground">
                              {tx.merchant || tx.category_name}
                            </p>
                            <p className="truncate text-[11px] text-muted-foreground">
                              {tx.category_name}
                            </p>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <p
                            className={`text-[13px] font-bold tabular-nums ${
                              isIncome
                                ? "text-[#15803D] dark:text-white"
                                : "text-foreground"
                            }`}
                          >
                            {isIncome ? "+ " : "- "}
                            {formatCurrency(tx.amount, currency)}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {formatTxDate(tx.occurred_on)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      <NotificationsSheet
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        notifications={notifications}
        seenIds={seenIds}
        unreadCount={unreadCount}
        onMarkAllRead={markAllRead}
      />
    </div>
  );
}

export default function OverviewPage() {
  return (
    <AppShell>
      <HomeContent />
    </AppShell>
  );
}
