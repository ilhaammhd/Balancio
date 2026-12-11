"use client";

import { useTheme } from "next-themes";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { CategorySpendItem } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

const FOREST_LIGHT_PALETTE = [
  "#0E3B2E", // Deep Forest Emerald
  "#2D6A4F", // Pine Green
  "#529471", // Fresh Sage
  "#84B59F", // Soft Eucalyptus
  "#B7D3C6", // Pale Mint
  "#D4E2DC", // Mist Sage
];

const DARK_MONO_PALETTE = [
  "#FAFAFA", // Pure White
  "#D4D4D8", // Platinum
  "#A1A1AA", // Silver
  "#71717A", // Zinc
  "#52525B", // Graphite
  "#3F3F46", // Charcoal
];

const TOOLTIP_STYLE = {
  backgroundColor: "hsl(var(--popover))",
  borderColor: "hsl(var(--border))",
  borderRadius: "14px",
  fontSize: "11px",
  color: "hsl(var(--popover-foreground))",
};

export function SpendingDonutChart({
  categories,
  totalSpent,
  currencyCode,
  centerLabel = "Total Spent",
}: {
  categories: CategorySpendItem[];
  totalSpent: number;
  currencyCode: string;
  centerLabel?: string;
}) {
  const { resolvedTheme } = useTheme();
  const palette =
    resolvedTheme === "dark" ? DARK_MONO_PALETTE : FOREST_LIGHT_PALETTE;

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
              <span className="truncate text-muted-foreground">{item.name}</span>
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
