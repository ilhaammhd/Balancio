"use client";

import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";

interface OnboardingModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function OnboardingModal({ open, onOpenChange }: OnboardingModalProps) {
  const { dashboard, notifyDataMutated } = useFinance();
  const profile = dashboard?.profile;

  const [fullName, setFullName] = React.useState("");
  const [startingBalance, setStartingBalance] = React.useState("");
  const [monthlyIncome, setMonthlyIncome] = React.useState("");
  const [salaryDay, setSalaryDay] = React.useState("1");
  const [nextPayday, setNextPayday] = React.useState("");
  const [savingsTarget, setSavingsTarget] = React.useState("");
  const [customCategories, setCustomCategories] = React.useState("");
  const [commitments, setCommitments] = React.useState<
    { title: string; amount: string; due_day: string }[]
  >([]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !profile) return;
    setFullName(profile.full_name || "");
    setStartingBalance(
      profile.starting_balance && profile.starting_balance !== "0.00"
        ? profile.starting_balance
        : "",
    );
    setMonthlyIncome(profile.monthly_income_expected || "");
    setSalaryDay(profile.salary_day ? String(profile.salary_day) : "1");
    setNextPayday(profile.next_payday || "");
    setSavingsTarget(profile.monthly_savings_target || "");
  }, [open, profile]);

  function addCommitmentRow() {
    setCommitments((prev) => [...prev, { title: "", amount: "", due_day: "5" }]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const parsedCommitments = commitments
        .filter((c) => c.title.trim() && Number.parseFloat(c.amount) > 0)
        .map((c) => ({
          title: c.title.trim(),
          amount: Number.parseFloat(c.amount),
          due_day: Math.min(31, Math.max(1, Number.parseInt(c.due_day, 10) || 1)),
        }));

      const extraCats = customCategories
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      await api.completeOnboarding({
        full_name: fullName.trim(),
        currency_code: profile?.currency_code || "INR",
        currency_symbol: profile?.currency_symbol || "₹",
        starting_balance: Number.parseFloat(startingBalance || "0") || 0,
        monthly_income_expected: monthlyIncome
          ? Number.parseFloat(monthlyIncome)
          : null,
        salary_day: salaryDay ? Number.parseInt(salaryDay, 10) : null,
        next_payday: nextPayday || null,
        monthly_savings_target: savingsTarget
          ? Number.parseFloat(savingsTarget)
          : null,
        commitments: parsedCommitments,
        categories: extraCats,
      });
      notifyDataMutated();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save onboarding.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Personal Financial Setup"
      description="Enter your current position in INR (₹). Optional fields can be skipped and updated anytime in Settings."
      className="max-w-xl"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Your Name (optional)
            </label>
            <Input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Amit"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Starting Available Balance (₹)
            </label>
            <Input
              type="number"
              step="0.01"
              value={startingBalance}
              onChange={(e) => setStartingBalance(e.target.value)}
              placeholder="0.00"
              className="font-mono"
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Expected Monthly Income (₹)
            </label>
            <Input
              type="number"
              step="0.01"
              min="0"
              value={monthlyIncome}
              onChange={(e) => setMonthlyIncome(e.target.value)}
              placeholder="Optional"
              className="font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Salary Day (1–31)
            </label>
            <Input
              type="number"
              min="1"
              max="31"
              value={salaryDay}
              onChange={(e) => setSalaryDay(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Next Payday
            </label>
            <Input
              type="date"
              value={nextPayday}
              onChange={(e) => setNextPayday(e.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Monthly Savings Target (₹, optional)
            </label>
            <Input
              type="number"
              step="0.01"
              min="0"
              value={savingsTarget}
              onChange={(e) => setSavingsTarget(e.target.value)}
              placeholder="e.g. 10000"
              className="font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Extra Categories (comma separated)
            </label>
            <Input
              value={customCategories}
              onChange={(e) => setCustomCategories(e.target.value)}
              placeholder="e.g. Subscriptions, Gym"
            />
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-border bg-background/40 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium">
              Fixed Monthly Commitments (optional)
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={addCommitmentRow}
            >
              <Plus className="h-3 w-3" />
              Add Bill
            </Button>
          </div>
          {commitments.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              Add rent, EMIs, electricity, or internet bills so they are reserved automatically before calculating daily safe spend.
            </p>
          ) : (
            <div className="space-y-2">
              {commitments.map((c, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <Input
                    className="col-span-5 h-8 text-xs"
                    placeholder="Title (e.g. Rent)"
                    value={c.title}
                    onChange={(e) => {
                      const next = [...commitments];
                      next[idx].title = e.target.value;
                      setCommitments(next);
                    }}
                  />
                  <Input
                    className="col-span-4 h-8 font-mono text-xs"
                    type="number"
                    placeholder="Amount"
                    value={c.amount}
                    onChange={(e) => {
                      const next = [...commitments];
                      next[idx].amount = e.target.value;
                      setCommitments(next);
                    }}
                  />
                  <Input
                    className="col-span-2 h-8 text-xs"
                    type="number"
                    min="1"
                    max="31"
                    placeholder="Day"
                    value={c.due_day}
                    onChange={(e) => {
                      const next = [...commitments];
                      next[idx].due_day = e.target.value;
                      setCommitments(next);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="col-span-1 h-8 w-8 text-muted-foreground hover:text-destructive"
                    onClick={() =>
                      setCommitments((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        {error && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Skip for Now
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving..." : "Save Financial Profile"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

