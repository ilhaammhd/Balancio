"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Calendar,
  ChevronRight,
  Download,
  PiggyBank,
  Sprout,
} from "lucide-react";
import { useTheme } from "next-themes";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useFinance } from "@/components/finance/finance-provider";
import { SpendingDonutChart } from "@/components/finance/spending-donut-chart";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { api } from "@/lib/api";
import type { ReportsData } from "@/lib/types";
import { cn, formatCurrency } from "@/lib/utils";

type AnalyticsTab = "spending" | "income" | "savings" | "goals";

function formatShortMonth(ym: string): string {
  const [, m] = ym.slice(0, 7).split("-").map(Number);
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
  if (!m) return ym;
  return `${months[(m - 1) % 12]}`;
}

function formatMonthYear(ym: string): string {
  const [y, m] = ym.slice(0, 7).split("-").map(Number);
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
  if (!m) return ym;
  return `${months[(m - 1) % 12]} ${y}`;
}

export default function AnalyticsPage() {
  const { dashboard, dataVersion } = useFinance();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const [tab, setTab] = React.useState<AnalyticsTab>("spending");
  const [months, setMonths] = React.useState(6);
  const [reports, setReports] = React.useState<ReportsData | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    void api
      .getReports(months)
      .then((res) => {
        if (active) setReports(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [months, dataVersion]);

  const snap = dashboard?.snapshot;
  const currency = reports?.currency_code || snap?.currency_code || "INR";

  const trendSeries = React.useMemo(() => {
    if (!reports) return [];
    return reports.monthly_series.map((m) => ({
      rawMonth: m.month,
      month: formatShortMonth(m.month),
      spending: Math.max(0, Number.parseFloat(m.expenses)),
      income: Math.max(0, Number.parseFloat(m.income)),
      savings: Math.max(0, Number.parseFloat(m.savings)),
    }));
  }, [reports]);

  const latestPoint = trendSeries[trendSeries.length - 1];
  const activeBarKey =
    tab === "income" ? "income" : tab === "savings" ? "savings" : "spending";
  const latestBarValue = latestPoint ? latestPoint[activeBarKey] : 0;

  // Prefer current month's snapshot breakdown if non-empty, else multi-month report breakdown
  const donutCategories =
    snap && snap.category_breakdown.length > 0
      ? snap.category_breakdown
      : reports?.category_breakdown || [];
  const donutTotal =
    snap && Number.parseFloat(snap.total_expenses) > 0
      ? Number.parseFloat(snap.total_expenses)
      : Number.parseFloat(reports?.total_expenses || "0");

  const avgSavingsRate = Number.parseFloat(
    reports?.average_savings_rate_pct || snap?.savings_rate_pct || "0",
  );
  const meetsTenPct = avgSavingsRate >= 10;

  function cyclePeriod() {
    setMonths((prev) => (prev === 6 ? 3 : prev === 3 ? 12 : 6));
  }

  return (
    <AppShell>
      <div className="space-y-4 pt-1">
        {/* Top Mobile Bar Matching Right Phone in Mockup */}
        <div className="flex items-center justify-between pt-[env(safe-area-inset-top)]">
          <Link
            href="/"
            aria-label="Back to Home"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-foreground transition-colors hover:bg-secondary/80"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>

          <h1 className="text-base font-bold tracking-tight text-foreground">
            Analytics
          </h1>

          <button
            type="button"
            onClick={cyclePeriod}
            title="Switch period (3m / 6m / 12m)"
            className="flex h-9 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-[11px] font-semibold text-foreground shadow-sm"
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>{months}m</span>
          </button>
        </div>

        {/* 4-Pill Segmented Filter Tabs Matching Mockup */}
        <div className="grid grid-cols-4 rounded-full bg-secondary p-1">
          {(
            [
              ["spending", "Spending"],
              ["income", "Income"],
              ["savings", "Savings"],
              ["goals", "Goals"],
            ] as const
          ).map(([key, label]) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={cn(
                  "rounded-full py-2 text-xs font-medium transition-all",
                  active
                    ? "bg-[#0E3B2E] font-semibold text-white shadow-sm dark:bg-white dark:text-black"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>

        {loading && !reports ? (
          <div className="space-y-3">
            <div className="h-64 animate-pulse rounded-3xl bg-secondary" />
            <div className="h-44 animate-pulse rounded-3xl bg-secondary" />
          </div>
        ) : tab === "goals" ? (
          /* Goals View */
          <div className="space-y-3">
            <div className="solid-surface space-y-3 rounded-3xl p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <PiggyBank className="h-4 w-4 text-[#0E3B2E] dark:text-white" />
                  <h2 className="text-sm font-bold text-foreground">
                    Protected Savings Goals
                  </h2>
                </div>
                <Link
                  href="/savings"
                  className="text-xs font-semibold text-[#0E3B2E] underline dark:text-white"
                >
                  Manage
                </Link>
              </div>

              {!dashboard?.savings_goals?.length ? (
                <p className="py-3 text-xs text-muted-foreground">
                  No savings goals created yet. Aim to save 10% of your monthly
                  income in a protected goal.
                </p>
              ) : (
                <div className="space-y-3">
                  {dashboard.savings_goals.map((g) => (
                    <div
                      key={g.id}
                      className="space-y-1.5 rounded-2xl bg-secondary/70 p-3"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-foreground">
                          {g.name}
                        </span>
                        <span className="font-bold tabular-nums text-[#0E3B2E] dark:text-white">
                          {Math.round(Number.parseFloat(g.progress_pct))}%
                        </span>
                      </div>
                      <Progress value={Number.parseFloat(g.progress_pct)} />
                      <p className="text-[11px] tabular-nums text-muted-foreground">
                        {formatCurrency(g.current_amount, currency)} of{" "}
                        {formatCurrency(g.target_amount, currency)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Primary Card: Donut for Spending, KPI Summary for Income / Savings */}
            {tab === "spending" ? (
              <div className="solid-surface rounded-3xl p-4">
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-foreground">
                    Your Spending
                  </h2>
                  <span className="text-xs font-medium text-muted-foreground">
                    {snap?.period_month
                      ? formatMonthYear(snap.period_month)
                      : `Last ${months}m`}
                  </span>
                </div>
                <SpendingDonutChart
                  categories={donutCategories}
                  totalSpent={donutTotal}
                  currencyCode={currency}
                  centerLabel="Total Spent"
                />
              </div>
            ) : (
              <div className="forest-hero-card rounded-3xl p-5">
                <p className="text-xs font-medium text-white/80">
                  {tab === "income"
                    ? `Total Income (${months} months)`
                    : `Net Saved (${months} months • 10% Target)`}
                </p>
                <p className="mt-1.5 text-3xl font-bold tabular-nums text-white">
                  {formatCurrency(
                    tab === "income"
                      ? reports?.total_income || "0"
                      : reports?.total_savings || "0",
                    currency,
                  )}
                </p>
                <p className="mt-2 text-xs text-emerald-200 dark:text-neutral-300">
                  Average savings rate: {avgSavingsRate.toFixed(1)}% / month
                </p>
              </div>
            )}

            {/* Coaching Callout (Sage in Light Mode, Pure Monochrome in Dark Mode) */}
            <Link
              href="/budgets"
              className="flex items-center gap-3 rounded-2xl bg-[#EAF2EC] p-3.5 transition-colors hover:bg-[#E1ECE4] dark:border dark:border-white/15 dark:bg-[#141414] dark:hover:bg-[#1A1A1A]"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D3E7D9] text-[#0E3B2E] dark:bg-neutral-800 dark:text-white">
                <Sprout className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-foreground">
                  {meetsTenPct
                    ? `You're saving ${avgSavingsRate.toFixed(0)}% — hitting your 10% goal!`
                    : "Target 10% monthly savings"}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {meetsTenPct
                    ? "Great job managing your spending and reserves."
                    : "Tap to view your 60/30/10 category spending caps."}
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            </Link>

            {/* Monthly Trend Bar Chart Matching Bottom of Right Phone in Mockup */}
            <div className="solid-surface rounded-3xl p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-bold text-foreground">
                  {tab === "income"
                    ? "Income Trend"
                    : tab === "savings"
                      ? "Savings Trend"
                      : "Spending Trend"}
                </h2>
                <span className="rounded-full bg-[#0E3B2E] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-white dark:bg-white dark:text-black">
                  {formatCurrency(latestBarValue, currency)}
                </span>
              </div>

              <div className="h-36 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={trendSeries}
                    margin={{ top: 6, right: 0, left: -24, bottom: 0 }}
                  >
                    <XAxis
                      dataKey="month"
                      tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      orientation="right"
                      tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: "transparent" }}
                      contentStyle={{
                        backgroundColor: isDark ? "#18181B" : "#0E3B2E",
                        border: isDark ? "1px solid rgba(255,255,255,0.16)" : "none",
                        borderRadius: "10px",
                        fontSize: "11px",
                        color: "#FFFFFF",
                      }}
                      formatter={(val: number) =>
                        formatCurrency(val, currency)
                      }
                    />
                    <Bar
                      dataKey={activeBarKey}
                      radius={[8, 8, 4, 4]}
                      maxBarSize={28}
                    >
                      {trendSeries.map((entry, idx) => {
                        const isLatest = idx === trendSeries.length - 1;
                        const fill = isLatest
                          ? isDark
                            ? "#FAFAFA"
                            : "#0E3B2E"
                          : isDark
                            ? "#3F3F46"
                            : "#A5BEB1";
                        return <Cell key={entry.rawMonth} fill={fill} />;
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-3 flex justify-end border-t border-border pt-2.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1.5 text-xs text-muted-foreground"
                  onClick={() => void api.downloadCsv()}
                >
                  <Download className="h-3.5 w-3.5" />
                  Export Ledger CSV
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
