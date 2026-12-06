"use client";

import * as React from "react";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { AppShell } from "@/components/layout/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { api } from "@/lib/api";
import type { BudgetStatusItem, Category } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

export default function BudgetsPage() {
  const { dashboard, activeMonth, setActiveMonth, dataVersion, notifyDataMutated } =
    useFinance();

  const [statuses, setStatuses] = React.useState<BudgetStatusItem[]>([]);
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [catName, setCatName] = React.useState("Food & Dining");
  const [limitAmt, setLimitAmt] = React.useState("");
  const [thresholdPct, setThresholdPct] = React.useState("80");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [st, cats] = await Promise.all([
        api.getBudgetStatuses(activeMonth),
        api.listCategories(),
      ]);
      setStatuses(st);
      setCategories(cats);
    } finally {
      setLoading(false);
    }
  }, [activeMonth]);

  React.useEffect(() => {
    void load();
  }, [load, dataVersion]);

  async function handleSaveBudget(e: React.FormEvent) {
    e.preventDefault();
    const limit = Number.parseFloat(limitAmt);
    if (!Number.isFinite(limit) || limit < 0) return;
    await api.createBudget({
      category_name: catName,
      period_month: activeMonth,
      limit_amount: limit,
      alert_threshold_pct: Number.parseFloat(thresholdPct) || 80,
    });
    setLimitAmt("");
    setModalOpen(false);
    notifyDataMutated();
  }

  async function handleDelete(id: string) {
    await api.deleteBudget(id);
    notifyDataMutated();
  }

  const currency = dashboard?.snapshot.currency_code || "INR";

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Budget Manager
            </h1>
            <p className="text-xs text-muted-foreground">
              Monthly category limits, spending progress, and overspending warnings.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={activeMonth}
              onChange={(e) => e.target.value && setActiveMonth(e.target.value)}
              className="h-9 rounded-lg border border-border bg-card px-3 text-xs"
            />
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => setModalOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Set Category Limit
            </Button>
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-muted-foreground">Loading budgets...</p>
        ) : statuses.length === 0 ? (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
              <div>
                <p className="text-sm font-medium">
                  No budgets configured for {activeMonth}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Set monthly limits for Food &amp; Dining, Groceries, Transport, or Shopping to get early overspending alerts.
                </p>
              </div>
              <Button size="sm" onClick={() => setModalOpen(true)}>
                Create First Budget
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {statuses.map((b) => {
              const pct = Number.parseFloat(b.utilization_pct);
              const isOver = b.status === "exceeded";
              const isWarn = b.status === "warning";

              return (
                <Card
                  key={b.budget_id}
                  className={isOver ? "border-destructive/40" : undefined}
                >
                  <CardHeader className="flex flex-row items-start justify-between pb-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <span>{b.category_name}</span>
                        <Badge
                          variant={
                            isOver
                              ? "destructive"
                              : isWarn
                                ? "warning"
                                : "default"
                          }
                        >
                          {isOver
                            ? "Exceeded"
                            : isWarn
                              ? "Near Limit"
                              : "On Track"}
                        </Badge>
                      </CardTitle>
                      <CardDescription className="mt-1 font-mono tabular-nums">
                        {formatCurrency(b.spent_amount, currency)} spent of{" "}
                        {formatCurrency(b.limit_amount, currency)}
                      </CardDescription>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      onClick={() => void handleDelete(b.budget_id)}
                      aria-label={`Delete ${b.category_name} budget`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    <Progress
                      value={pct}
                      indicatorClassName={
                        isOver
                          ? "bg-destructive"
                          : isWarn
                            ? "bg-highlight"
                            : "bg-primary"
                      }
                    />
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-muted-foreground">
                        {pct}% used
                      </span>
                      <span
                        className={`font-mono font-medium tabular-nums ${
                          isOver ? "text-destructive" : "text-primary"
                        }`}
                      >
                        {isOver
                          ? `Over by ${formatCurrency(Math.abs(Number.parseFloat(b.remaining_amount)), currency)}`
                          : `${formatCurrency(b.remaining_amount, currency)} left`}
                      </span>
                    </div>
                    {isOver && (
                      <div className="flex items-center gap-1.5 text-[11px] text-destructive">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Spending exceeded monthly limit for {b.category_name}.
                        </span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <Dialog
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="Set Monthly Category Budget"
        description={`Applies to ${activeMonth}. Updating an existing category replaces its limit.`}
      >
        <form onSubmit={(e) => void handleSaveBudget(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Category
            </label>
            <select
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              className="flex h-9 w-full rounded-lg border border-input bg-background/80 px-3 text-sm"
            >
              {categories
                .filter((c) => c.kind !== "income")
                .map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Monthly Limit ({dashboard?.snapshot.currency_symbol || "₹"})
              </label>
              <Input
                type="number"
                step="0.01"
                min="0"
                required
                value={limitAmt}
                onChange={(e) => setLimitAmt(e.target.value)}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Alert Threshold (%)
              </label>
              <Input
                type="number"
                min="1"
                max="100"
                value={thresholdPct}
                onChange={(e) => setThresholdPct(e.target.value)}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit">Save Budget</Button>
          </div>
        </form>
      </Dialog>
    </AppShell>
  );
}
