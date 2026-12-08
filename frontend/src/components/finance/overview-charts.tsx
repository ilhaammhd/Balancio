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

export const FOREST_LIGHT_PALETTE = [
  "#0E3B2E", // Deep Forest Emerald
  "#2D6A4F", // Pine Green
  "#529471", // Fresh Sage
  "#84B59F", // Soft Eucalyptus
  "#B7D3C6", // Pale Mint
  "#D4E2DC", // Mist Sage
];

export const FOREST_DARK_PALETTE = [
  "#34D399", // Emerald Mint
  "#10B981", // Emerald
  "#6EE7B7", // Soft Mint
  "#059669", // Deep Emerald
  "#A7F3D0", // Pale Mint
  "#047857", // Forest
];

const TOOLTIP_STYLE = {
  backgroundColor: "hsl(var(--popover))",
  borderColor: "hsl(var(--border))",
  borderRadius: "14px",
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
  const isDark = resolvedTheme === "dark";
  const strokeColor = isDark ? "#34D399" : "#0E3B2E";

  if (!data || data.length === 0) return null;

  return (
    <div className="h-20 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="forestSpark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity={0.32} />
              <stop offset="100%" stopColor={strokeColor} stopOpacity={0.0} />
            </linearGradient>
          </defs>
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            formatter={(val: number) => [
              formatCurrency(val, currencyCode),
              "Balance",
            ]}
          />
          <Area
            type="monotone"
            dataKey="balance"
            stroke={strokeColor}
            strokeWidth={2.2}
            fill="url(#forestSpark)"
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
  currencyCode,
  centerLabel = "Total Spent",
}: {
  categories: CategorySpendItem[];
  totalSpent: number;
  monthlyIncome?: number;
  currencyCode: string;
  centerLabel?: string;
}) {
  const { resolvedTheme } = useTheme();
  const palette =
    resolvedTheme === "dark" ? FOREST_DARK_PALETTE : FOREST_LIGHT_PALETTE;

  if (categories.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-2xl border border-dashed border-border text-xs text-muted-foreground">
        No expenses recorded for this period yet.
      </div>
    );
  }

  const pieData = categories.slice(0, 6).map((c, idx) => ({
    name: c.category_name,
    value: Number.parseFloat(c.amount),
    share: Math.round(Number.parseFloat(c.share_pct)),
    color: palette[idx % palette.length],
  }));

  return (
    <div className="space-y-4">
      <div className="relative mx-auto h-48 w-48">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={pieData}
              dataKey="value"
              nameKey="name"
              innerRadius={60}
              outerRadius={84}
              paddingAngle={2.5}
              cornerRadius={5}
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
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
          <span className="font-sans text-lg font-bold tracking-tight tabular-nums text-foreground">
            {formatCurrency(totalSpent, currencyCode)}
          </span>
          <span className="mt-0.5 text-[11px] text-muted-foreground">
            {centerLabel}
          </span>
        </div>
      </div>

      {/* 2-Column Clean Dot Legend Matching Mockup */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 pt-1">
        {pieData.map((item) => (
          <div
            key={item.name}
            className="flex items-center justify-between gap-2 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              <span className="truncate text-muted-foreground">
                {item.name}
              </span>
            </div>
            <span className="shrink-0 font-semibold tabular-nums text-foreground">
              {item.share}%
            </span>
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
        <span className="text-base font-semibold tabular-nums text-foreground">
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
  const isDark = resolvedTheme === "dark";
  const incomeFill = isDark ? "#34D399" : "#0E3B2E";
  const expenseFill = isDark ? "#1E4D3B" : "#9BB5A8";

  if (!data || data.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-2xl border border-dashed border-border text-xs text-muted-foreground">
        Record income or expenses to view monthly cashflow trends.
      </div>
    );
  }

  return (
    <div className="h-44 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, left: -16, bottom: 0 }}>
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
            tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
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
