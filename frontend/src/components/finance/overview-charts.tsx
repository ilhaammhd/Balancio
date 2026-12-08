"use client";

import { useTheme } from "next-themes";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { CategorySpendItem } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

const LIGHT_CHART_COLORS = [
  "#778D7A", // Sage Green
  "#D4C4A8", // Warm Sand
  "#415A77", // Steel Blue
  "#6885A6", // Light Steel
  "#96A899", // Muted Sage
  "#C86D6D", // Muted Red
];

const DARK_MONO_CHART_COLORS = [
  "#FAFAFA", // Pure White
  "#D4D4D8", // Platinum
  "#A1A1AA", // Silver Gray
  "#71717A", // Zinc Gray
  "#52525B", // Charcoal
  "#3F3F46", // Deep Graphite
];

const TOOLTIP_STYLE = {
  backgroundColor: "hsl(var(--popover))",
  borderColor: "hsl(var(--border))",
  borderRadius: "12px",
  fontSize: "11px",
  color: "hsl(var(--popover-foreground))",
};

export function BalanceSparkline({
  data,
  currencyCode,
}: {
  data: { date: string; balance: number }[];
  currencyCode: string;
}) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme !== "light";
  const strokeColor = isDark ? "#FAFAFA" : "#778D7A";

  if (!data || data.length === 0) return null;

  return (
    <div className="h-20 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="sageSpark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity={isDark ? 0.3 : 0.42} />
              <stop offset="100%" stopColor={strokeColor} stopOpacity={0.0} />
            </linearGradient>
          </defs>
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            formatter={(val: number) => [formatCurrency(val, currencyCode), "Balance"]}
          />
          <Area
            type="monotone"
            dataKey="balance"
            stroke={strokeColor}
            strokeWidth={2.2}
            fill="url(#sageSpark)"
            animationDuration={450}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SpendingDonutChart({
  categories,
  totalSpent,
  monthlyIncome,
  currencyCode,
}: {
  categories: CategorySpendItem[];
  totalSpent: number;
  monthlyIncome: number;
  currencyCode: string;
}) {
  const { resolvedTheme } = useTheme();
  const palette =
    resolvedTheme !== "light" ? DARK_MONO_CHART_COLORS : LIGHT_CHART_COLORS;

  const spentPct =
    monthlyIncome > 0
      ? Math.min(999, Math.round((totalSpent / monthlyIncome) * 100))
      : totalSpent > 0
        ? 100
        : 0;

  if (categories.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">
        No expenses recorded for this month yet.
      </div>
    );
  }

  const pieData = categories.slice(0, 6).map((c, idx) => ({
    name: c.category_name,
    value: Number.parseFloat(c.amount),
    share: c.share_pct,
    color: palette[idx % palette.length],
  }));

  return (
    <div className="grid items-center gap-4 sm:grid-cols-12">
      <div className="relative h-44 sm:col-span-5">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={pieData}
              dataKey="value"
              nameKey="name"
              innerRadius={50}
              outerRadius={70}
              paddingAngle={2}
              stroke="none"
              animationDuration={450}
            >
              {pieData.map((entry) => (
                <Cell key={entry.name} fill={entry.color} />
              ))}
            </Pie>
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              formatter={(val: number) => formatCurrency(val, currencyCode)}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-semibold tabular-nums text-foreground">
            {spentPct}%
          </span>
          <span className="text-[11px] text-muted-foreground">
            {monthlyIncome > 0 ? "of income" : "spent"}
          </span>
        </div>
      </div>

      <div className="space-y-2.5 sm:col-span-7">
        {pieData.map((item) => (
          <div
            key={item.name}
            className="flex items-center justify-between text-xs"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              <span className="truncate text-foreground">{item.name}</span>
            </div>
            <div className="flex shrink-0 items-center gap-3 font-mono tabular-nums">
              <span className="font-semibold text-foreground">
                {formatCurrency(item.value, currencyCode)}
              </span>
              <span className="w-10 text-right text-muted-foreground">
                {Math.round(Number.parseFloat(item.share))}%
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function UsageRing({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
      <svg className="h-24 w-24 -rotate-90" viewBox="0 0 88 88">
        <circle
          cx="44"
          cy="44"
          r={radius}
          fill="none"
          stroke="hsl(var(--secondary))"
          strokeWidth="8"
        />
        <circle
          cx="44"
          cy="44"
          r={radius}
          fill="none"
          stroke="hsl(var(--primary))"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          className="transition-all duration-500 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono text-base font-semibold tabular-nums text-foreground">
          {clamped}%
        </span>
        <span className="text-[10px] text-muted-foreground">Used</span>
      </div>
    </div>
  );
}

export function IncomeVsExpensesChart({
  data,
  currencyCode,
}: {
  data: { month: string; income: number; expenses: number }[];
  currencyCode: string;
}) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme !== "light";
  const incomeFill = isDark ? "#FAFAFA" : "#778D7A";
  const expenseFill = isDark ? "#52525B" : "#415A77";

  if (!data || data.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">
        Record income or expenses to view monthly cashflow trends.
      </div>
    );
  }

  return (
    <div className="h-48 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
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
            contentStyle={TOOLTIP_STYLE}
            formatter={(val: number) => formatCurrency(val, currencyCode)}
          />
          <Legend wrapperStyle={{ fontSize: "11px" }} />
          <Bar
            dataKey="income"
            name="Income"
            fill={incomeFill}
            radius={[6, 6, 0, 0]}
            animationDuration={450}
          />
          <Bar
            dataKey="expenses"
            name="Expenses"
            fill={expenseFill}
            radius={[6, 6, 0, 0]}
            animationDuration={450}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
