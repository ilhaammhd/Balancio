"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  Check,
  ChevronRight,
  Lightbulb,
  Lock,
  MessageSquare,
  PiggyBank,
  Plus,
  Receipt,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import {
  BalanceSparkline,
  IncomeVsExpensesChart,
  SpendingDonutChart,
  UsageRing,
} from "@/components/finance/overview-charts";
import { AppShell } from "@/components/layout/app-shell";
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
import { formatCurrency } from "@/lib/utils";

function greetingByHour(): string {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 17) return "Good afternoon";
  return "Good evening";
}

export default function OverviewPage() {
  const {
    dashboard,
    loading,
    error,
    activeMonth,
    setActiveMonth,
    refreshDashboard,
    notifyDataMutated,
    openTxModal,
    setTxModalOpen,
    setOnboardingOpen,
    setAiOpen,
    askAccountant,
    showToast,
  } = useFinance();

  const [payingId, setPayingId] = React.useState<string | null>(null);
  const [enablingDemo, setEnablingDemo] = React.useState(false);

  async function handlePayCommitment(id: string) {
    setPayingId(id);
    try {
      await api.payCommitment(id, true);
      showToast("Commitment paid — balance and metrics updated.");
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

  const reservedTotal = snap
    ? Number.parseFloat(snap.reserved_commitments) +
      Number.parseFloat(snap.protected_savings_reserved)
    : 0;

  const monthlyIncomeVal = snap ? Number.parseFloat(snap.monthly_income) : 0;
  const totalExpensesVal = snap ? Number.parseFloat(snap.total_expenses) : 0;
  const budgetLimitVal = snap
    ? Number.parseFloat(snap.monthly_budget_limit_total)
    : 0;
  const usageBase = budgetLimitVal > 0 ? budgetLimitVal : monthlyIncomeVal;
  const usedPercent =
    usageBase > 0
      ? Math.min(100, Math.round((totalExpensesVal / usageBase) * 100))
      : totalExpensesVal > 0
        ? 100
        : 0;

  const savingsCurrent = snap
    ? Number.parseFloat(snap.total_savings_accumulated)
    : 0;
  const savingsTarget = snap ? Number.parseFloat(snap.savings_target_total) : 0;
  const savingsPct =
    savingsTarget > 0
      ? Math.min(100, Math.round((savingsCurrent / savingsTarget) * 100))
      : 0;

  const firstGoal = dashboard?.savings_goals?.[0];
  const topInsight = snap?.insights?.[0];
  const showSetupBanner =
    dashboard && !dashboard.has_real_records && !profile?.demo_mode_enabled;

  return (
    <AppShell>
      <div className="space-y-4 sm:space-y-5">
        {/* Welcome Section & Prominent Add Income / Add Expense Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              {greetingByHour()}
              {profile?.full_name ? `, ${profile.full_name}` : ""}
            </h1>
            <p className="text-xs text-muted-foreground">
              Your Balancio ledger, cashflow, and payday guard at a glance.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              value={activeMonth}
              onChange={(e) => e.target.value && setActiveMonth(e.target.value)}
              aria-label="Select month"
              className="liquid-glass hidden h-9 rounded-xl px-3 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary sm:block"
            />
            <Button
              size="sm"
              className="h-9 gap-1.5"
              onClick={() => openTxModal("income")}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Income
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-9 gap-1.5"
              onClick={() => openTxModal("expense")}
            >
              <Plus className="h-3.5 w-3.5 text-destructive" />
              Add Expense
            </Button>
          </div>
        </div>

        {/* Loading & Error States */}
        {loading && !dashboard && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="solid-surface h-28 animate-pulse rounded-2xl"
              />
            ))}
          </div>
        )}

        {error && (
          <Card className="border-destructive/40 bg-destructive/10">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2 text-xs text-destructive">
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
            </CardContent>
          </Card>
        )}

        {/* Explicit Onboarding / Demo Mode Banner */}
        {showSetupBanner && (
          <Card variant="glass">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">
                  Start with your real numbers — or preview Demo Mode
                </p>
                <p className="max-w-xl text-xs text-muted-foreground">
                  Every balance and metric comes directly from your stored
                  transactions. Set your opening balance and payday, or try
                  sample INR data.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setOnboardingOpen(true)}>
                  Guided Financial Setup
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={enablingDemo}
                  onClick={() => void handleEnableDemo()}
                >
                  {enablingDemo ? "Loading Demo..." : "Try Demo INR Data"}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {snap && dashboard && (
          <>
            {/* Row 1: Hero Available Balance (Liquid Glass) + Solid Financial KPIs */}
            <div className="grid gap-4 lg:grid-cols-12">
              <Card variant="glass" className="relative overflow-hidden lg:col-span-6">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 text-xs font-medium text-muted-foreground">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/15 text-primary">
                        <Wallet className="h-4 w-4" />
                      </span>
                      <span>Available Balance</span>
                    </div>
                    <div className="liquid-glass-pill flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-foreground">
                      <CalendarClock className="h-3 w-3 text-highlight" />
                      <span className="tabular-nums">
                        {snap.days_until_payday} days left
                      </span>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  <div>
                    <p className="font-mono text-3xl font-semibold tracking-tight tabular-nums text-foreground sm:text-4xl">
                      {formatCurrency(snap.available_balance, currency)}
                    </p>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Discretionary left:{" "}
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          snap.is_deficit ? "text-destructive" : "text-primary"
                        }`}
                      >
                        {formatCurrency(snap.discretionary_remaining, currency)}
                      </span>{" "}
                      &bull; Net month savings:{" "}
                      <span className="font-mono font-medium tabular-nums text-highlight">
                        {formatCurrency(snap.monthly_net_savings, currency)}
                      </span>
                    </p>
                  </div>
                  <BalanceSparkline
                    data={snap.balance_sparkline}
                    currencyCode={currency}
                  />
                </CardContent>
              </Card>

              {/* Desktop / Tablet 2x2 Solid Surfaces */}
              <div className="hidden gap-4 sm:grid sm:grid-cols-2 lg:col-span-6">
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      Monthly Income
                    </CardTitle>
                    <ArrowDownLeft className="h-4 w-4 text-primary" />
                  </CardHeader>
                  <CardContent>
                    <p className="font-mono text-2xl font-semibold tabular-nums">
                      {formatCurrency(snap.monthly_income, currency)}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Received in {snap.period_month}
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      Monthly Spending
                    </CardTitle>
                    <ArrowUpRight className="h-4 w-4 text-destructive" />
                  </CardHeader>
                  <CardContent>
                    <p className="font-mono text-2xl font-semibold tabular-nums">
                      {formatCurrency(snap.total_expenses, currency)}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Today:{" "}
                      <span className="font-mono font-medium tabular-nums text-highlight">
                        {formatCurrency(snap.today_spending, currency)}
                      </span>
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      Average Monthly Spend
                    </CardTitle>
                    <TrendingUp className="h-4 w-4 text-highlight" />
                  </CardHeader>
                  <CardContent>
                    <p className="font-mono text-2xl font-semibold tabular-nums">
                      {formatCurrency(snap.average_monthly_spending, currency)}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Across {snap.active_spending_months} active month
                      {snap.active_spending_months === 1 ? "" : "s"}
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      Reserved &amp; Savings
                    </CardTitle>
                    <Lock className="h-4 w-4 text-muted-foreground" />
                  </CardHeader>
                  <CardContent>
                    <p className="font-mono text-2xl font-semibold tabular-nums">
                      {formatCurrency(reservedTotal, currency)}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Goal savings:{" "}
                      <span className="font-mono tabular-nums text-primary">
                        {formatCurrency(snap.total_savings_accumulated, currency)}
                      </span>
                    </p>
                  </CardContent>
                </Card>
              </div>
            </div>

            {/* Mobile 4-Column Compact Summary Strip (< sm) */}
            <div className="grid grid-cols-4 gap-2 sm:hidden">
              <div className="solid-surface flex flex-col items-center rounded-2xl p-2.5 text-center">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-destructive/15 text-destructive">
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </span>
                <span className="mt-1.5 text-[10px] text-muted-foreground">
                  Today
                </span>
                <span className="mt-0.5 font-mono text-xs font-semibold tabular-nums">
                  {formatCurrency(snap.today_spending, currency)}
                </span>
              </div>

              <div className="solid-surface flex flex-col items-center rounded-2xl p-2.5 text-center">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-primary">
                  <ArrowDownLeft className="h-3.5 w-3.5" />
                </span>
                <span className="mt-1.5 text-[10px] text-muted-foreground">
                  Income
                </span>
                <span className="mt-0.5 font-mono text-xs font-semibold tabular-nums">
                  {formatCurrency(snap.monthly_income, currency)}
                </span>
              </div>

              <div className="solid-surface flex flex-col items-center rounded-2xl p-2.5 text-center">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                  <TrendingUp className="h-3.5 w-3.5" />
                </span>
                <span className="mt-1.5 text-[10px] text-muted-foreground">
                  Month
                </span>
                <span className="mt-0.5 font-mono text-xs font-semibold tabular-nums">
                  {formatCurrency(snap.total_expenses, currency)}
                </span>
              </div>

              <div className="solid-surface flex flex-col items-center rounded-2xl p-2.5 text-center">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-highlight/15 text-highlight">
                  <Lock className="h-3.5 w-3.5" />
                </span>
                <span className="mt-1.5 text-[10px] text-muted-foreground">
                  Avg/Mo
                </span>
                <span className="mt-0.5 font-mono text-xs font-semibold tabular-nums">
                  {formatCurrency(snap.average_monthly_spending, currency)}
                </span>
              </div>
            </div>

            {/* Mobile Usage Ring + Daily Safe-to-Spend Card (< sm) */}
            <Card className="sm:hidden">
              <CardContent className="flex items-center gap-4 p-4">
                <UsageRing percent={usedPercent} />
                <div className="min-w-0 flex-1 space-y-2">
                  <Link
                    href="/income"
                    className="flex items-center justify-between text-xs font-medium text-foreground"
                  >
                    <span>Daily Safe-to-Spend</span>
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                  </Link>
                  <div className="flex items-baseline gap-1">
                    <span className="font-mono text-xl font-semibold tabular-nums">
                      {formatCurrency(snap.daily_safe_to_spend, currency)}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      / day
                    </span>
                  </div>
                  <Progress
                    value={snap.is_deficit ? 0 : 72}
                    indicatorClassName={
                      snap.is_deficit ? "bg-destructive" : "bg-primary"
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Based on remaining discretionary funds
                  </p>
                </div>
              </CardContent>
            </Card>

            {/* Mobile & Tablet Floating Glass AI Accountant Card (< xl) */}
            <Card variant="glass" className="xl:hidden">
              <CardContent className="flex items-center gap-3 p-3.5">
                <div className="liquid-glass-pill flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-highlight">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Balancio AI Accountant
                    </span>
                    <span className="flex items-center gap-1 text-[10px] font-medium text-primary">
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      Online
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                    {topInsight
                      ? topInsight.detail
                      : "Ask how much you spent today, average monthly spend, or record an expense."}
                  </p>
                </div>
                <Button
                  size="icon"
                  variant="glass"
                  className="h-9 w-9 shrink-0 rounded-xl"
                  onClick={() => setAiOpen(true)}
                  aria-label="Open AI Accountant chat"
                >
                  <MessageSquare className="h-4 w-4 text-primary" />
                </Button>
              </CardContent>
            </Card>

            {/* Row 2: Monthly Income vs Expenses Chart + Spending Category Analytics */}
            <div className="grid gap-4 lg:grid-cols-12">
              <Card className="lg:col-span-6">
                <CardHeader className="flex flex-row items-center justify-between pb-3">
                  <div>
                    <CardTitle>Monthly Income vs. Expenses</CardTitle>
                    <CardDescription>
                      6-month cashflow from recorded transactions
                    </CardDescription>
                  </div>
                  <Link
                    href="/analytics"
                    className="flex items-center gap-1 text-xs font-medium text-highlight hover:underline"
                  >
                    Analytics <ArrowRight className="h-3 w-3" />
                  </Link>
                </CardHeader>
                <CardContent>
                  <IncomeVsExpensesChart
                    data={snap.monthly_cashflow_series}
                    currencyCode={currency}
                  />
                </CardContent>
              </Card>

              <Card className="lg:col-span-6">
                <CardHeader className="flex flex-row items-center justify-between pb-3">
                  <div>
                    <CardTitle>Spending Category Breakdown</CardTitle>
                    <CardDescription>
                      Expense distribution for {snap.period_month}
                    </CardDescription>
                  </div>
                  <div className="text-right font-mono text-xs tabular-nums">
                    <span className="font-semibold text-foreground">
                      {formatCurrency(snap.total_expenses, currency)}
                    </span>
                    {monthlyIncomeVal > 0 && (
                      <span className="text-muted-foreground">
                        {" "}
                        / {formatCurrency(snap.monthly_income, currency)}
                      </span>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  <SpendingDonutChart
                    categories={snap.category_breakdown}
                    totalSpent={totalExpensesVal}
                    monthlyIncome={monthlyIncomeVal}
                    currencyCode={currency}
                  />
                </CardContent>
              </Card>
            </div>

            {/* Row 3: Daily Safe to Spend, Savings & Insights, & Upcoming Commitments */}
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-12">
              <Card className="hidden sm:block lg:col-span-3">
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    Daily Safe to Spend
                  </CardTitle>
                  <ShieldCheck className="h-4 w-4 text-primary" />
                </CardHeader>
                <CardContent className="space-y-2.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-2xl font-semibold tabular-nums">
                      {formatCurrency(snap.daily_safe_to_spend, currency)}
                    </span>
                    <span className="text-xs text-muted-foreground">/ day</span>
                  </div>
                  <Progress
                    value={snap.is_deficit ? 0 : 75}
                    indicatorClassName={
                      snap.is_deficit ? "bg-destructive" : "bg-primary"
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {snap.days_until_payday} day(s) until {snap.effective_payday}
                  </p>
                </CardContent>
              </Card>

              <Card className="hidden sm:block lg:col-span-4">
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    Savings &amp; Accountant Insight
                  </CardTitle>
                  <PiggyBank className="h-4 w-4 text-highlight" />
                </CardHeader>
                <CardContent className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono tabular-nums">
                      {formatCurrency(snap.total_savings_accumulated, currency)}{" "}
                      <span className="text-muted-foreground">
                        / {formatCurrency(snap.savings_target_total, currency)}
                      </span>
                    </span>
                    <span className="font-mono font-medium text-primary">
                      {savingsPct}%
                    </span>
                  </div>
                  <Progress value={savingsPct} />
                  {topInsight ? (
                    <button
                      type="button"
                      onClick={() =>
                        askAccountant("How much can I save this month?")
                      }
                      className="liquid-glass flex w-full items-start gap-2 rounded-xl p-2.5 text-left transition-all hover:border-foreground/25"
                    >
                      <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-highlight" />
                      <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                        {topInsight.title} —{" "}
                        {firstGoal ? firstGoal.name : "Ask Balancio"}
                      </span>
                    </button>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Monthly savings capacity:{" "}
                      <span className="font-mono tabular-nums text-foreground">
                        {formatCurrency(snap.monthly_net_savings, currency)}
                      </span>
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card className="md:col-span-2 lg:col-span-5">
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <div>
                    <CardTitle>Upcoming Commitments</CardTitle>
                    <CardDescription className="hidden sm:block">
                      Reserved before safe daily spend
                    </CardDescription>
                  </div>
                  <Link
                    href="/expenses"
                    className="flex items-center gap-1 text-xs font-medium text-highlight hover:underline"
                  >
                    View all <ArrowRight className="h-3 w-3" />
                  </Link>
                </CardHeader>
                <CardContent>
                  {dashboard.upcoming_commitments.length === 0 ? (
                    <p className="py-2 text-xs text-muted-foreground">
                      No upcoming bills. Manage commitments under{" "}
                      <Link
                        href="/expenses"
                        className="text-highlight underline"
                      >
                        Expenses
                      </Link>
                      .
                    </p>
                  ) : (
                    <div className="divide-y divide-border">
                      {dashboard.upcoming_commitments.slice(0, 3).map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-highlight/15 text-highlight">
                              <Receipt className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium text-foreground">
                                {c.title}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {c.next_due_date}
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-mono text-xs font-semibold tabular-nums">
                              {formatCurrency(c.amount, currency)}
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-[11px]"
                              disabled={payingId === c.id}
                              onClick={() => void handlePayCommitment(c.id)}
                            >
                              <Check className="h-3 w-3 text-primary" />
                              <span className="hidden sm:inline">Pay</span>
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Row 4: Recent Transactions */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <div>
                  <CardTitle>Recent Transactions</CardTitle>
                  <CardDescription className="hidden sm:block">
                    Latest recorded salary credits, deductions, and daily expenses
                  </CardDescription>
                </div>
                <Link
                  href="/transactions"
                  className="flex items-center gap-1 text-xs font-medium text-highlight hover:underline"
                >
                  View all <ArrowRight className="h-3 w-3" />
                </Link>
              </CardHeader>
              <CardContent>
                {dashboard.recent_transactions.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
                    <span>No transactions recorded yet.</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setTxModalOpen(true)}
                    >
                      Record First Transaction
                    </Button>
                  </div>
                ) : (
                  <div className="divide-y divide-border">
                    {dashboard.recent_transactions.slice(0, 6).map((tx) => (
                      <div
                        key={tx.id}
                        className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                              tx.type === "income"
                                ? "bg-primary/15 text-primary"
                                : tx.type === "deduction"
                                  ? "bg-highlight/15 text-highlight"
                                  : "bg-secondary text-secondary-foreground"
                            }`}
                          >
                            {tx.type === "income" ? (
                              <TrendingUp className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-foreground">
                              {tx.merchant || tx.notes || tx.category_name}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {tx.occurred_on} &bull; {tx.category_name}
                              {tx.type === "deduction" ? " (Deduction)" : ""}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${
                            tx.type === "income"
                              ? "text-primary"
                              : tx.type === "deduction"
                                ? "text-highlight"
                                : "text-destructive"
                          }`}
                        >
                          {tx.type === "income" ? "+ " : "- "}
                          {formatCurrency(tx.amount, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}
