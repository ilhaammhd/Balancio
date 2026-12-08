"use client";

import * as React from "react";
import { CalendarDays, Check, Plus, Trash2 } from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";

interface OnboardingModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const QUICK_BILL_PRESETS = ["Rent", "Loan / EMI", "Wi-Fi / Mobile", "Electricity"];
const QUICK_CATEGORY_CHIPS = ["Gym", "Fuel", "Education", "Family", "Subscriptions"];

function ordinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

function computeNextPaydayPreview(
  salaryDayStr: string,
  exactPaydayStr: string,
): { dateLabel: string; daysLeft: number } {
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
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

  let targetYear = now.getFullYear();
  let targetMonth = now.getMonth(); // 0-based
  let targetDay = 1;

  if (exactPaydayStr && /^\d{4}-\d{2}-\d{2}$/.test(exactPaydayStr)) {
    const [y, m, d] = exactPaydayStr.split("-").map(Number);
    targetYear = y;
    targetMonth = m - 1;
    targetDay = d;
  } else {
    const rawDay = Math.min(31, Math.max(1, Number.parseInt(salaryDayStr, 10) || 1));
    const maxThisMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
    const clampedThisMonth = Math.min(rawDay, maxThisMonth);
    const candidateUtc = Date.UTC(targetYear, targetMonth, clampedThisMonth);

    if (candidateUtc >= todayUtc) {
      targetDay = clampedThisMonth;
    } else {
      if (targetMonth === 11) {
        targetYear += 1;
        targetMonth = 0;
      } else {
        targetMonth += 1;
      }
      const maxNextMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
      targetDay = Math.min(rawDay, maxNextMonth);
    }
  }

  const targetUtc = Date.UTC(targetYear, targetMonth, targetDay);
  const diffDays = Math.max(1, Math.round((targetUtc - todayUtc) / 86_400_000));
  const dateLabel = `${String(targetDay).padStart(2, "0")} ${months[targetMonth]} ${targetYear}`;
  return { dateLabel, daysLeft: diffDays };
}

export function OnboardingModal({ open, onOpenChange }: OnboardingModalProps) {
  const { dashboard, notifyDataMutated } = useFinance();
  const profile = dashboard?.profile;
  const sym = profile?.currency_symbol || "₹";

  const [fullName, setFullName] = React.useState("");
  const [startingBalance, setStartingBalance] = React.useState("");
  const [monthlyIncome, setMonthlyIncome] = React.useState("");
  const [salaryDay, setSalaryDay] = React.useState("5");
  const [nextPayday, setNextPayday] = React.useState("");
  const [showCustomPayday, setShowCustomPayday] = React.useState(false);
  const [savingsTarget, setSavingsTarget] = React.useState("");
  const [selectedChips, setSelectedChips] = React.useState<string[]>([]);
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
    setSalaryDay(profile.salary_day ? String(profile.salary_day) : "5");
    setNextPayday(profile.next_payday || "");
    setShowCustomPayday(Boolean(profile.next_payday));
    setSavingsTarget(profile.monthly_savings_target || "");
  }, [open, profile]);

  function addCommitmentRow(presetTitle = "") {
    setCommitments((prev) => [
      ...prev,
      { title: presetTitle, amount: "", due_day: "5" },
    ]);
  }

  function toggleCategoryChip(chip: string) {
    setSelectedChips((prev) =>
      prev.includes(chip) ? prev.filter((c) => c !== chip) : [...prev, chip],
    );
  }

  // Live Plain-English Safe-Spend Preview (with 10% Monthly Savings default)
  const balanceNum = Math.max(0, Number.parseFloat(startingBalance || "0") || 0);
  const incomeNum = Math.max(0, Number.parseFloat(monthlyIncome || "0") || 0);
  const recommendedTenPct = Math.round(
    (incomeNum > 0 ? incomeNum : balanceNum) * 0.1,
  );
  const savingsGoalNum = savingsTarget
    ? Math.max(0, Number.parseFloat(savingsTarget) || 0)
    : recommendedTenPct;
  const totalBillsNum = commitments.reduce((sum, c) => {
    const val = Number.parseFloat(c.amount || "0");
    return sum + (Number.isFinite(val) && val > 0 ? val : 0);
  }, 0);
  const freeToSpendNum = balanceNum - totalBillsNum - Math.min(balanceNum, savingsGoalNum);
  const paydayPreview = computeNextPaydayPreview(
    salaryDay,
    showCustomPayday ? nextPayday : "",
  );
  const dailySafeNum =
    freeToSpendNum > 0 ? freeToSpendNum / paydayPreview.daysLeft : 0;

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
          due_day: Math.min(
            31,
            Math.max(1, Number.parseInt(c.due_day, 10) || 1),
          ),
        }));

      const typedCats = customCategories
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const extraCats = Array.from(new Set([...selectedChips, ...typedCats]));

      await api.completeOnboarding({
        full_name: fullName.trim(),
        currency_code: profile?.currency_code || "INR",
        currency_symbol: sym,
        starting_balance: Number.parseFloat(startingBalance || "0") || 0,
        monthly_income_expected: monthlyIncome
          ? Number.parseFloat(monthlyIncome)
          : null,
        salary_day: salaryDay ? Number.parseInt(salaryDay, 10) : null,
        next_payday: showCustomPayday && nextPayday ? nextPayday : null,
        monthly_savings_target: savingsTarget
          ? Number.parseFloat(savingsTarget)
          : incomeNum > 0
            ? Math.round(incomeNum * 0.1)
            : null,
        commitments: parsedCommitments,
        categories: extraCats,
      });
      notifyDataMutated();
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save your setup.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Quick Money Setup"
      description="Set your current cash, payday, and 10% monthly savings so Balancio calculates your safe daily spend."
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        {/* Step 1: Current Money */}
        <div className="space-y-3 rounded-2xl border border-border bg-secondary/35 p-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
              1
            </span>
            <p className="text-xs font-semibold tracking-tight text-foreground">
              About You &amp; Your Current Money
            </p>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <label className="text-xs font-medium text-foreground">
                  Your Name
                </label>
                <span className="text-[11px] text-muted-foreground">
                  Optional
                </span>
              </div>
              <Input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Ilhaam"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <label className="text-xs font-medium text-foreground">
                  Money You Have Right Now ({sym})
                </label>
                <span className="text-[11px] text-muted-foreground">
                  Bank + wallet
                </span>
              </div>
              <Input
                type="number"
                step="0.01"
                value={startingBalance}
                onChange={(e) => setStartingBalance(e.target.value)}
                placeholder="e.g. 15000"
                className="font-mono"
              />
            </div>
          </div>
        </div>

        {/* Step 2: Salary & Payday */}
        <div className="space-y-3 rounded-2xl border border-border bg-secondary/35 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
                2
              </span>
              <p className="text-xs font-semibold tracking-tight text-foreground">
                Monthly Salary &amp; Payday
              </p>
            </div>
            <span className="text-[11px] text-muted-foreground">Optional</span>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <label className="text-xs font-medium text-foreground">
                  Monthly Salary / Income ({sym})
                </label>
                <span className="text-[11px] text-muted-foreground">
                  60 / 30 / 10 plan
                </span>
              </div>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={monthlyIncome}
                onChange={(e) => setMonthlyIncome(e.target.value)}
                placeholder="e.g. 45000"
                className="font-mono"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-foreground">
                Which Date Do You Get Paid?
              </label>
              <select
                value={salaryDay}
                onChange={(e) => setSalaryDay(e.target.value)}
                className="flex h-10 w-full rounded-[12px] border border-input bg-background px-3.5 text-xs text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={String(d)}>
                    Every {ordinalDay(d)} of the month
                  </option>
                ))}
              </select>

              <div className="flex items-center justify-between gap-2 rounded-[12px] border border-border bg-card px-3 py-2 text-[11px]">
                <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                  <CalendarDays className="h-3.5 w-3.5 shrink-0 text-foreground" />
                  <span className="truncate">
                    Next:{" "}
                    <strong className="font-semibold text-foreground">
                      {paydayPreview.dateLabel}
                    </strong>{" "}
                    ({paydayPreview.daysLeft}d)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowCustomPayday((v) => !v)}
                  className="shrink-0 font-medium text-foreground underline hover:opacity-80"
                >
                  {showCustomPayday ? "Monthly day" : "Exact date"}
                </button>
              </div>
            </div>
          </div>

          {showCustomPayday && (
            <div className="space-y-1.5 border-t border-border pt-2.5">
              <label className="block text-xs font-medium text-foreground">
                Exact Next Payday Date
              </label>
              <Input
                type="date"
                value={nextPayday}
                onChange={(e) => setNextPayday(e.target.value)}
              />
            </div>
          )}
        </div>

        {/* Step 3: Monthly Bills & Savings Goal */}
        <div className="space-y-3 rounded-2xl border border-border bg-secondary/35 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
                3
              </span>
              <p className="text-xs font-semibold tracking-tight text-foreground">
                Savings Goal &amp; Monthly Bills
              </p>
            </div>
            <span className="text-[11px] text-muted-foreground">Optional</span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-foreground">
                Monthly Savings Goal ({sym})
              </label>
              {recommendedTenPct > 0 ? (
                <button
                  type="button"
                  onClick={() => setSavingsTarget(String(recommendedTenPct))}
                  className="shrink-0 rounded-lg border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-primary"
                >
                  Use 10% ({sym}
                  {recommendedTenPct.toLocaleString("en-IN")})
                </button>
              ) : (
                <span className="text-[11px] text-muted-foreground">
                  10% default
                </span>
              )}
            </div>
            <Input
              type="number"
              step="0.01"
              min="0"
              value={savingsTarget}
              onChange={(e) => setSavingsTarget(e.target.value)}
              placeholder={
                recommendedTenPct > 0
                  ? `Auto 10% (${sym}${recommendedTenPct.toLocaleString("en-IN")}/mo)`
                  : "Auto 10% of monthly income"
              }
              className="font-mono"
            />
          </div>

          <div className="space-y-2.5 border-t border-border pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium text-foreground">
                  Upcoming Monthly Bills
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Locked first so you don&apos;t spend bill money.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 gap-1 rounded-[10px] bg-card px-2.5 text-xs"
                onClick={() => addCommitmentRow("")}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Bill
              </Button>
            </div>

            {/* 2x2 Balanced Quick Bill Presets */}
            <div className="grid grid-cols-2 gap-1.5">
              {QUICK_BILL_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => addCommitmentRow(preset)}
                  className="flex items-center justify-center gap-1 rounded-[10px] border border-border bg-card px-2.5 py-2 text-[11px] font-medium text-muted-foreground transition-colors hover:border-foreground/35 hover:text-foreground"
                >
                  <span>+ {preset}</span>
                </button>
              ))}
            </div>

            {commitments.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="grid grid-cols-[1fr_84px_50px_32px] gap-1.5 px-0.5 text-[10px] font-medium text-muted-foreground">
                  <span>Bill Name</span>
                  <span>Amount ({sym})</span>
                  <span>Day</span>
                  <span />
                </div>
                {commitments.map((c, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-[1fr_84px_50px_32px] items-center gap-1.5"
                  >
                    <Input
                      className="h-9 px-2.5 text-xs"
                      placeholder="Rent"
                      value={c.title}
                      onChange={(e) => {
                        const next = [...commitments];
                        next[idx].title = e.target.value;
                        setCommitments(next);
                      }}
                    />
                    <Input
                      className="h-9 px-2.5 font-mono text-xs"
                      type="number"
                      placeholder="5000"
                      value={c.amount}
                      onChange={(e) => {
                        const next = [...commitments];
                        next[idx].amount = e.target.value;
                        setCommitments(next);
                      }}
                    />
                    <Input
                      className="h-9 px-2 text-center font-mono text-xs"
                      type="number"
                      min="1"
                      max="31"
                      placeholder="5"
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
                      className="h-9 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() =>
                        setCommitments((prev) =>
                          prev.filter((_, i) => i !== idx),
                        )
                      }
                      aria-label="Remove bill"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Easy Spending Tags */}
          <div className="space-y-2 border-t border-border pt-3">
            <div>
              <label className="block text-xs font-medium text-foreground">
                Add Extra Spending Categories
              </label>
              <p className="text-[11px] text-muted-foreground">
                Food, Travel, Shopping &amp; Bills are already included.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CATEGORY_CHIPS.map((chip) => {
                const active = selectedChips.includes(chip);
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => toggleCategoryChip(chip)}
                    className={`flex items-center gap-1 rounded-[10px] border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {active ? <Check className="h-3 w-3" /> : "+"}
                    <span>{chip}</span>
                  </button>
                );
              })}
            </div>
            <Input
              value={customCategories}
              onChange={(e) => setCustomCategories(e.target.value)}
              placeholder="Custom tags (e.g. Coffee, Pet Care)"
              className="h-9 text-xs"
            />
          </div>
        </div>

        {/* Live Plain-English Summary Preview (Clean 2x2 Bento Grid) */}
        <div className="rounded-2xl border border-border bg-card p-3.5 text-xs shadow-sm">
          <div className="flex items-center justify-between">
            <span className="font-semibold tracking-tight text-foreground">
              Your Live Safe-to-Spend Preview
            </span>
            <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
              {paydayPreview.daysLeft}d cycle
            </span>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <div className="rounded-[12px] border border-border bg-secondary/35 p-2.5">
              <p className="text-[11px] text-muted-foreground">Cash Today</p>
              <p className="mt-0.5 truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                {sym}
                {balanceNum.toLocaleString("en-IN", {
                  maximumFractionDigits: 0,
                })}
              </p>
            </div>
            <div className="rounded-[12px] border border-border bg-secondary/35 p-2.5">
              <p className="text-[11px] text-muted-foreground">
                {savingsTarget ? "Savings Goal" : "10% Savings"}
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                -{sym}
                {savingsGoalNum.toLocaleString("en-IN", {
                  maximumFractionDigits: 0,
                })}
              </p>
            </div>
            <div className="rounded-[12px] border border-border bg-secondary/35 p-2.5">
              <p className="text-[11px] text-muted-foreground">
                Kept for Bills
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                -{sym}
                {totalBillsNum.toLocaleString("en-IN", {
                  maximumFractionDigits: 0,
                })}
              </p>
            </div>
            <div className="rounded-[12px] border border-primary/40 bg-primary/10 p-2.5">
              <p className="text-[11px] font-medium text-foreground/80">
                Safe Per Day
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-bold tabular-nums text-foreground">
                {sym}
                {Math.round(dailySafeNum).toLocaleString("en-IN")}/day
              </p>
            </div>
          </div>

          <p className="mt-2.5 text-[11px] leading-relaxed text-muted-foreground">
            {freeToSpendNum >= 0 ? (
              <>
                You have{" "}
                <strong className="font-semibold text-foreground">
                  {sym}
                  {freeToSpendNum.toLocaleString("en-IN", {
                    maximumFractionDigits: 0,
                  })}
                </strong>{" "}
                free to spend across{" "}
                <strong className="font-semibold text-foreground">
                  {paydayPreview.daysLeft} days
                </strong>{" "}
                until {paydayPreview.dateLabel}.
              </>
            ) : (
              <>
                Upcoming bills exceed your current cash by{" "}
                <strong className="font-semibold text-foreground">
                  {sym}
                  {Math.abs(freeToSpendNum).toLocaleString("en-IN", {
                    maximumFractionDigits: 0,
                  })}
                </strong>
                . Add income or adjust bills anytime.
              </>
            )}
          </p>
        </div>

        {error && (
          <p className="rounded-[12px] border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <Button
            type="button"
            variant="outline"
            className="h-10 w-full rounded-[12px] text-xs"
            onClick={() => onOpenChange(false)}
          >
            Skip for Now
          </Button>
          <Button
            type="submit"
            disabled={saving}
            className="h-10 w-full rounded-[12px] text-xs"
          >
            {saving ? "Saving..." : "Save & Start"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
