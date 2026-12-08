"use client";

import * as React from "react";
import { Download } from "lucide-react";
import { useTheme } from "next-themes";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useFinance } from "@/components/finance/finance-provider";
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
import type { ReportsData } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

export default function ReportsPage() {
  const { dataVersion } = useFinance();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme !== "light";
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

  const currency = reports?.currency_code || "INR";

  const chartData = React.useMemo(() => {
    if (!reports) return [];
    return reports.monthly_series.map((m) => ({
      month: m.month,
      Income: Number.parseFloat(m.income),
      Expenses: Number.parseFloat(m.expenses),
      Savings: Number.parseFloat(m.savings),
    }));
  }, [reports]);

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Analytics &amp; Financial Reports
            </h1>
            <p className="text-xs text-muted-foreground">
              Monthly income vs. expenses, category breakdown, savings rate, and CSV export.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={months}
              onChange={(e) => setMonths(Number(e.target.value))}
              className="liquid-glass h-9 rounded-xl px-3 text-xs text-foreground"
            >
              <option value={3}>Last 3 Months</option>
              <option value={6}>Last 6 Months</option>
              <option value={12}>Last 12 Months</option>
            </select>
            <Button
              variant="outline"
              size="sm"
              className="h-9 gap-1.5"
              onClick={() => void api.downloadCsv()}
            >
              <Download className="h-3.5 w-3.5 text-highlight" />
              Export CSV
            </Button>
          </div>
        </div>

        {loading && !reports ? (
          <p className="text-xs text-muted-foreground">Generating report...</p>
        ) : reports ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    Total Income ({months}m)
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-primary">
                    {formatCurrency(reports.total_income, currency)}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    Total Expenses ({months}m)
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-destructive">
                    {formatCurrency(reports.total_expenses, currency)}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    Total Saved ({months}m)
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-highlight">
                    {formatCurrency(reports.total_savings, currency)}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    Avg Savings Rate
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-primary">
                    {reports.average_savings_rate_pct}%
                  </p>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-6 lg:grid-cols-12">
              <Card className="lg:col-span-7">
                <CardHeader>
                  <CardTitle>Income vs. Expenses Trend</CardTitle>
                  <CardDescription>
                    Month-by-month cashflow and net savings
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData}>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="hsl(var(--border))"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="month"
                          tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "hsl(var(--popover))",
                            borderColor: "hsl(var(--border))",
                            borderRadius: "12px",
                            fontSize: "11px",
                            color: "hsl(var(--popover-foreground))",
                          }}
                          formatter={(val: number) =>
                            formatCurrency(val, currency)
                          }
                        />
                        <Legend wrapperStyle={{ fontSize: "11px" }} />
                        <Bar
                          dataKey="Income"
                          fill={isDark ? "#FAFAFA" : "#778D7A"}
                          radius={[6, 6, 0, 0]}
                        />
                        <Bar
                          dataKey="Expenses"
                          fill={isDark ? "#52525B" : "#415A77"}
                          radius={[6, 6, 0, 0]}
                        />
                        <Bar
                          dataKey="Savings"
                          fill={isDark ? "#A1A1AA" : "#D4C4A8"}
                          radius={[6, 6, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>

              <Card className="lg:col-span-5">
                <CardHeader>
                  <CardTitle>Category Breakdown</CardTitle>
                  <CardDescription>
                    Cumulative expense share across the selected window
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {reports.category_breakdown.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No expense transactions recorded in this window.
                    </p>
                  ) : (
                    reports.category_breakdown.map((cat) => (
                      <div key={cat.category_name} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium">{cat.category_name}</span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {formatCurrency(cat.amount, currency)} (
                            {cat.share_pct}%)
                          </span>
                        </div>
                        <Progress value={Number.parseFloat(cat.share_pct)} />
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
