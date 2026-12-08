"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react";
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
import type {
  BudgetStatusItem,
  Category,
  SmartFinancialPlan,
} from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

export default function BudgetsPage() {
  const {
    dashboard,
    activeMonth,
    setActiveMonth,
    dataVersion,
    notifyDataMutated,
    askAccountant,
    openTxModal,
    showToast,
  } = useFinance();

  const [statuses, setStatuses] = React.useState<BudgetStatusItem[]>([]);
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [plan, setPlan] = React.useState<SmartFinancialPlan | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [applyingKey, setApplyingKey] = React.useState<string | null>(null);
  const [enablingDemo, setEnablingDemo] = React.useState(false);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [catName, setCatName] = React.useState("Food");
  const [limitAmt, setLimitAmt] = React.useState("");
  const [thresholdPct, setThresholdPct] = React.useState("80");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [st, cats, recPlan] = await Promise.all([
        api.getBudgetStatuses(activeMonth),
        api.listCategories(),
        api.getBudgetRecommendations(activeMonth),
      ]);
      setStatuses(st);
      setCategories(cats);
      setPlan(recPlan);
      const expenseCats = cats.filter((c) => c.kind !== "income");
      if (expenseCats.length > 0) {
        setCatName((prev) =>
          expenseCats.some((c) => c.name === prev) ? prev : expenseCats[0].name,
        );
      }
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
    showToast(`Budget limit saved for ${catName}.`);
    notifyDataMutated();
  }

  async function handleApplyRecommendations(targetCategories?: string[]) {
    const key = targetCategories ? targetCategories[0] : "__all__";
    setApplyingKey(key);
    try {
      const applied = await api.applyBudgetRecommendations(
        activeMonth,
        targetCategories,
      );
      showToast(
        targetCategories
          ? `Applied recommended limit for ${targetCategories[0]}.`
          : `Applied ${applied.length} AI-recommended monthly spending limits.`,
      );
      notifyDataMutated();
    } finally {
      setApplyingKey(null);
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

  async function handleDelete(id: string) {
    await api.deleteBudget(id);
    notifyDataMutated();
  }

  const currency =
    plan?.currency_code || dashboard?.snapshot.currency_code || "INR";
  const hasIncomeOrRecs =
    plan &&
    (Number.parseFloat(plan.income_basis) > 0 ||
      plan.category_recommendations.length > 0);

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Budget &amp; Investment Planner
            </h1>
            <p className="text-xs text-muted-foreground">
              AI-recommended category spending limits, 60/30/10 cashflow split
              (10% monthly savings), and monthly SIP / investment allocation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              value={activeMonth}
              onChange={(e) => e.target.value && setActiveMonth(e.target.value)}
              className="h-9 rounded-lg border border-border bg-card px-3 text-xs"
            />
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                askAccountant(
                  "Analyse my spending, recommend monthly spending limits, and show how I should spend and invest.",
                )
              }
            >
              <Sparkles className="h-3.5 w-3.5 text-highlight" />
              Ask AI Advisor
            </Button>
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => setModalOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Custom Limit
            </Button>
          </div>
        </div>

        {/* AI Spending Limit & Investment Blueprint */}
        {plan && (
          <Card variant="glass">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-highlight" />
                    <CardTitle>AI Spend &amp; Invest Blueprint</CardTitle>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {plan.period_month}
                    </Badge>
                  </div>
                  <CardDescription className="text-xs text-foreground/90">
                    {plan.headline}
                  </CardDescription>
                </div>

                {!hasIncomeOrRecs && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() => openTxModal("income")}
                    >
                      + Add Monthly Income
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={enablingDemo}
                      onClick={() => void handleEnableDemo()}
                    >
                      {enablingDemo ? "Loading..." : "Try Demo INR Data"}
                    </Button>
                  </div>
                )}
              </div>
            </CardHeader>

            {hasIncomeOrRecs && (
              <CardContent className="space-y-5">
                {/* 3-Pillar Monthly Allocation: Needs / Wants / Invest */}
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="solid-surface rounded-2xl p-3.5">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>1. Essentials &amp; Fixed Bills</span>
                      <span className="font-mono">{plan.needs_pct}%</span>
                    </div>
                    <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums">
                      {formatCurrency(plan.needs_recommended, currency)}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Includes {formatCurrency(plan.fixed_commitments_monthly, currency)} fixed commitments
                    </p>
                  </div>

                  <div className="solid-surface rounded-2xl p-3.5">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>2. Flexible Lifestyle Wants</span>
                      <span className="font-mono">{plan.wants_pct}%</span>
                    </div>
                    <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums">
                      {formatCurrency(plan.wants_recommended, currency)}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      ~{formatCurrency(plan.recommended_daily_discretionary, currency)}/day guilt-free pace
                    </p>
                  </div>

                  <div className="solid-surface rounded-2xl border-primary/35 p-3.5">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>3. Monthly Savings &amp; Invest</span>
                      <span className="font-mono text-primary">
                        {plan.invest_pct}%
                      </span>
                    </div>
                    <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-primary">
                      {formatCurrency(plan.invest_recommended, currency)}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Emergency buffer: {plan.emergency_coverage_months} / 3.0 mo covered
                    </p>
                  </div>
                </div>

                {/* 3-Bucket Investment Plan */}
                {Number.parseFloat(plan.invest_recommended) > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        <TrendingUp className="h-3.5 w-3.5 text-primary" />
                        How to Invest Your{" "}
                        {formatCurrency(plan.invest_recommended, currency)}/mo
                      </p>
                      <span className="text-[11px] text-muted-foreground">
                        Advisory allocation (non-custodial)
                      </span>
                    </div>

                    <div className="grid gap-3 md:grid-cols-3">
                      {plan.investment_allocations.map((bucket) => (
                        <div
                          key={bucket.bucket_name}
                          className="solid-surface flex flex-col justify-between rounded-2xl p-3.5"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-semibold text-foreground">
                                {bucket.bucket_name}
                              </p>
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {bucket.allocation_pct}%
                              </Badge>
                            </div>
                            <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-primary">
                              {formatCurrency(bucket.monthly_amount, currency)}
                              <span className="text-xs font-normal text-muted-foreground">
                                {" "}
                                /mo
                              </span>
                            </p>
                            <p className="mt-1 text-[11px] font-medium text-foreground/85">
                              {bucket.vehicle_examples}
                            </p>
                          </div>
                          <p className="mt-2 border-t border-border pt-2 text-[11px] leading-relaxed text-muted-foreground">
                            {bucket.purpose}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Coaching Notes */}
                {plan.coaching_notes.length > 0 && (
                  <div className="rounded-xl border border-border bg-background/50 p-3">
                    <ul className="space-y-1.5 text-xs text-muted-foreground">
                      {plan.coaching_notes.map((note, idx) => (
                        <li key={idx} className="leading-relaxed">
                          &bull; {note}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            )}
          </Card>
        )}

        {/* Recommended Category Spending Limits (1-Click Apply) */}
        {plan && plan.category_recommendations.length > 0 && (
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-3">
              <div>
                <CardTitle>Recommended Monthly Spending Limits</CardTitle>
                <CardDescription>
                  Sized from your income, recurring bills, and historical category habits
                </CardDescription>
              </div>
              <Button
                size="sm"
                className="gap-1.5"
                disabled={applyingKey === "__all__"}
                onClick={() => void handleApplyRecommendations()}
              >
                <Check className="h-3.5 w-3.5" />
                {applyingKey === "__all__"
                  ? "Applying..."
                  : "Apply All Recommended Limits"}
              </Button>
            </CardHeader>
            <CardContent>
              <div className="divide-y divide-border">
                {plan.category_recommendations.map((rec) => {
                  const alreadyApplied =
                    rec.existing_limit !== null &&
                    Number.parseFloat(rec.existing_limit) ===
                      Number.parseFloat(rec.recommended_limit);

                  return (
                    <div
                      key={rec.category_name}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            {rec.category_name}
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            {rec.tier}
                          </Badge>
                          {rec.action === "trim" && (
                            <Badge variant="warning" className="text-[10px]">
                              Trim Spend
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {rec.rationale}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        <div className="text-right">
                          <p className="font-mono text-sm font-semibold tabular-nums text-foreground">
                            {formatCurrency(rec.recommended_limit, currency)}
                            <span className="text-[11px] font-normal text-muted-foreground">
                              /mo
                            </span>
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            Spent: {formatCurrency(rec.current_month_spent, currency)}
                          </p>
                        </div>

                        <Button
                          size="sm"
                          variant={alreadyApplied ? "ghost" : "outline"}
                          className="h-7 px-2.5 text-xs"
                          disabled={
                            alreadyApplied || applyingKey === rec.category_name
                          }
                          onClick={() =>
                            void handleApplyRecommendations([rec.category_name])
                          }
                        >
                          {alreadyApplied
                            ? "Applied ✓"
                            : applyingKey === rec.category_name
                              ? "..."
                              : "Apply"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Active Configured Budgets Progress */}
        <div className="space-y-3">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Active Category Limits ({statuses.length})
          </h2>

          {loading ? (
            <p className="text-xs text-muted-foreground">Loading budgets...</p>
          ) : statuses.length === 0 ? (
            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
                <div>
                  <p className="text-sm font-medium">
                    No active limits saved for {activeMonth} yet
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Apply the AI-recommended limits above in one click, or set a
                    custom category cap manually.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setModalOpen(true)}
                >
                  Set Custom Limit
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
                            Spending exceeded monthly limit for{" "}
                            {b.category_name}.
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
