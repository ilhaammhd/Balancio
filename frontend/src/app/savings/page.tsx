"use client";

import * as React from "react";
import { PiggyBank, Plus, ShieldCheck, Trash2 } from "lucide-react";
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
import type { SavingsContribution, SavingsGoal } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

export default function SavingsPage() {
  const { dashboard, dataVersion, notifyDataMutated } = useFinance();

  const [goals, setGoals] = React.useState<SavingsGoal[]>([]);
  const [contributions, setContributions] = React.useState<SavingsContribution[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [goalModal, setGoalModal] = React.useState(false);
  const [goalName, setGoalName] = React.useState("");
  const [targetAmt, setTargetAmt] = React.useState("");
  const [initialAmt, setInitialAmt] = React.useState("0");
  const [targetDate, setTargetDate] = React.useState("");
  const [isProtected, setIsProtected] = React.useState(true);

  const [contribGoal, setContribGoal] = React.useState<SavingsGoal | null>(null);
  const [contribAmt, setContribAmt] = React.useState("");
  const [contribDate, setContribDate] = React.useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [allocType, setAllocType] = React.useState<"reserve" | "external_transfer">(
    "reserve",
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getSavings();
      setGoals(res.goals);
      setContributions(res.contributions);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load, dataVersion]);

  async function handleCreateGoal(e: React.FormEvent) {
    e.preventDefault();
    const target = Number.parseFloat(targetAmt);
    if (!goalName.trim() || !Number.isFinite(target) || target <= 0) return;
    await api.createSavingsGoal({
      name: goalName.trim(),
      target_amount: target,
      current_amount: Number.parseFloat(initialAmt) || 0,
      target_date: targetDate || null,
      is_protected: isProtected,
    });
    setGoalName("");
    setTargetAmt("");
    setInitialAmt("0");
    setTargetDate("");
    setGoalModal(false);
    notifyDataMutated();
  }

  async function handleAddContribution(e: React.FormEvent) {
    e.preventDefault();
    if (!contribGoal) return;
    const amt = Number.parseFloat(contribAmt);
    if (!Number.isFinite(amt) || amt <= 0) return;
    await api.createSavingsContribution({
      goal_id: contribGoal.id,
      amount: amt,
      contributed_on: contribDate,
      allocation_type: allocType,
    });
    setContribAmt("");
    setContribGoal(null);
    notifyDataMutated();
  }

  async function handleDeleteGoal(id: string) {
    await api.deleteSavingsGoal(id);
    notifyDataMutated();
  }

  const currency = dashboard?.snapshot.currency_code || "INR";

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Savings Planner
            </h1>
            <p className="text-xs text-muted-foreground">
              Protected reserves reduce daily safe spend without distorting your actual bank balance.
            </p>
          </div>
          <Button
            size="sm"
            className="gap-1.5"
            onClick={() => setGoalModal(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            New Savings Goal
          </Button>
        </div>

        {loading ? (
          <p className="text-xs text-muted-foreground">Loading savings goals...</p>
        ) : goals.length === 0 ? (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
              <div>
                <p className="text-sm font-medium">No savings goals created yet</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Create an Emergency Fund or target goal and protect contributions from daily discretionary spend.
                </p>
              </div>
              <Button size="sm" onClick={() => setGoalModal(true)}>
                Create Goal
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {goals.map((g) => (
              <Card key={g.id}>
                <CardHeader className="flex flex-row items-start justify-between pb-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <PiggyBank className="h-4 w-4 text-highlight" />
                      <span>{g.name}</span>
                      {g.is_protected && (
                        <Badge variant="default" className="gap-1 text-[10px]">
                          <ShieldCheck className="h-3 w-3" />
                          Protected
                        </Badge>
                      )}
                    </CardTitle>
                    <CardDescription className="mt-1">
                      {g.target_date ? `Target date: ${g.target_date}` : "No deadline set"}
                    </CardDescription>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                    onClick={() => void handleDeleteGoal(g.id)}
                    aria-label={`Delete ${g.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Progress value={Number.parseFloat(g.progress_pct)} />
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono tabular-nums">
                      {formatCurrency(g.current_amount, currency)}{" "}
                      <span className="text-muted-foreground">
                        / {formatCurrency(g.target_amount, currency)}
                      </span>
                    </span>
                    <span className="font-mono font-medium text-primary">
                      {g.progress_pct}%
                    </span>
                  </div>
                  <div className="flex justify-end">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => setContribGoal(g)}
                    >
                      + Log Contribution
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Recent Contributions */}
        {contributions.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Contribution History</CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-border/60">
              {contributions.map((sc) => {
                const goalName =
                  goals.find((g) => g.id === sc.goal_id)?.name || "Savings Goal";
                return (
                  <div
                    key={sc.id}
                    className="flex items-center justify-between py-2.5 text-xs first:pt-0 last:pb-0"
                  >
                    <div>
                      <p className="font-medium">{goalName}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {sc.contributed_on} &bull;{" "}
                        {sc.allocation_type === "reserve"
                          ? "Protected Reserve (inside account)"
                          : "External Transfer (linked expense)"}
                      </p>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-primary">
                      + {formatCurrency(sc.amount, currency)}
                    </span>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Create Goal Modal */}
      <Dialog
        open={goalModal}
        onOpenChange={setGoalModal}
        title="Create Savings Goal"
      >
        <form onSubmit={(e) => void handleCreateGoal(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Goal Name
            </label>
            <Input
              required
              value={goalName}
              onChange={(e) => setGoalName(e.target.value)}
              placeholder="e.g. Emergency Fund"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Target Amount ({dashboard?.snapshot.currency_symbol || "₹"})
              </label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={targetAmt}
                onChange={(e) => setTargetAmt(e.target.value)}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Already Saved ({dashboard?.snapshot.currency_symbol || "₹"})
              </label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={initialAmt}
                onChange={(e) => setInitialAmt(e.target.value)}
                className="font-mono"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Target Date (optional)
            </label>
            <Input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={isProtected}
              onChange={(e) => setIsProtected(e.target.checked)}
            />
            Protect reserved contributions from daily safe-spending allowance
          </label>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setGoalModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit">Create Goal</Button>
          </div>
        </form>
      </Dialog>

      {/* Log Contribution Modal */}
      <Dialog
        open={Boolean(contribGoal)}
        onOpenChange={(open) => !open && setContribGoal(null)}
        title={`Contribute to ${contribGoal?.name || "Goal"}`}
        description="Choose Protected Reserve (earmarked inside your balance) or External Transfer (creates an outflow transaction)."
      >
        <form onSubmit={(e) => void handleAddContribution(e)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Amount ({dashboard?.snapshot.currency_symbol || "₹"})
              </label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={contribAmt}
                onChange={(e) => setContribAmt(e.target.value)}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Date
              </label>
              <Input
                type="date"
                required
                value={contribDate}
                onChange={(e) => setContribDate(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Allocation Method
            </label>
            <select
              value={allocType}
              onChange={(e) =>
                setAllocType(e.target.value as "reserve" | "external_transfer")
              }
              className="flex h-9 w-full rounded-lg border border-input bg-background/80 px-3 text-xs"
            >
              <option value="reserve">
                Protected Reserve (earmarked inside primary account)
              </option>
              <option value="external_transfer">
                External Transfer (moved out to separate savings account)
              </option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setContribGoal(null)}
            >
              Cancel
            </Button>
            <Button type="submit">Save Contribution</Button>
          </div>
        </form>
      </Dialog>
    </AppShell>
  );
}
