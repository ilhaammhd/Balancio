"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Plus, Receipt, Trash2 } from "lucide-react";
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
import { api } from "@/lib/api";
import type { Commitment, Transaction } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

export default function ExpensesPage() {
  const {
    dashboard,
    dataVersion,
    notifyDataMutated,
    openTxModal,
    showToast,
  } = useFinance();

  const [expenses, setExpenses] = React.useState<Transaction[]>([]);
  const [deductions, setDeductions] = React.useState<Transaction[]>([]);
  const [commitments, setCommitments] = React.useState<Commitment[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const [commitmentModal, setCommitmentModal] = React.useState(false);
  const [billTitle, setBillTitle] = React.useState("");
  const [billAmt, setBillAmt] = React.useState("");
  const [billDueDate, setBillDueDate] = React.useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [billFrequency, setBillFrequency] = React.useState("monthly");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [exp, ded, com] = await Promise.all([
        api.listTransactions({ type: "expense" }),
        api.listTransactions({ type: "deduction" }),
        api.listCommitments(),
      ]);
      setExpenses(exp);
      setDeductions(ded);
      setCommitments(com);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load, dataVersion]);

  async function handleCreateCommitment(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number.parseFloat(billAmt);
    if (!billTitle.trim() || !Number.isFinite(amt) || amt <= 0) return;
    const dueDay = Number.parseInt(billDueDate.slice(8, 10), 10) || 1;
    await api.createCommitment({
      title: billTitle.trim(),
      amount: amt,
      category_name: "Bills",
      due_day: dueDay,
      next_due_date: billDueDate,
      frequency: billFrequency,
      reserve_in_safe_spend: true,
    });
    setBillTitle("");
    setBillAmt("");
    setCommitmentModal(false);
    showToast("Commitment added and reserved from discretionary spend.");
    notifyDataMutated();
  }

  async function handlePay(id: string) {
    setBusyId(id);
    try {
      await api.payCommitment(id, true);
      showToast("Commitment paid and logged to expenses.");
      notifyDataMutated();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteCommitment(id: string) {
    setBusyId(id);
    try {
      await api.deleteCommitment(id);
      notifyDataMutated();
    } finally {
      setBusyId(null);
    }
  }

  const snap = dashboard?.snapshot;
  const currency = snap?.currency_code || "INR";
  const outflows = [...expenses, ...deductions].sort((a, b) =>
    b.occurred_on.localeCompare(a.occurred_on),
  );

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Expenses &amp; Deductions
            </h1>
            <p className="text-xs text-muted-foreground">
              Manage daily expenses, bank/loan deductions, and recurring monthly bills.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => openTxModal("deduction")}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5 text-highlight" />
              Add Deduction
            </Button>
            <Button size="sm" onClick={() => openTxModal("expense")}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Add Expense
            </Button>
          </div>
        </div>

        {snap && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Today&apos;s Spending
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-mono text-2xl font-semibold tabular-nums text-destructive">
                  {formatCurrency(snap.today_spending, currency)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Monthly Spending
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-mono text-2xl font-semibold tabular-nums">
                  {formatCurrency(snap.total_expenses, currency)}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Includes {formatCurrency(snap.monthly_deductions, currency)} deductions
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Average Monthly Spend
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-mono text-2xl font-semibold tabular-nums text-highlight">
                  {formatCurrency(snap.average_monthly_spending, currency)}
                </p>
                <Link
                  href="/budgets"
                  className="mt-1 inline-block text-[11px] font-medium text-primary hover:underline"
                >
                  Configure category budgets &rarr;
                </Link>
              </CardContent>
            </Card>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Fixed Commitments &amp; Bills</CardTitle>
                <CardDescription>
                  Reserved automatically from safe daily spend
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCommitmentModal(true)}
              >
                + Add Bill
              </Button>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-xs text-muted-foreground">Loading...</p>
              ) : commitments.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
                  No commitments added yet.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {commitments.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Receipt className="h-4 w-4 shrink-0 text-highlight" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-xs font-medium">{c.title}</p>
                            <Badge variant="outline" className="text-[10px]">
                              {c.frequency}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            Due: {c.next_due_date}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono text-xs font-semibold tabular-nums">
                          {formatCurrency(c.amount, currency)}
                        </span>
                        {c.status === "upcoming" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-[11px]"
                            disabled={busyId === c.id}
                            onClick={() => void handlePay(c.id)}
                          >
                            <Check className="h-3 w-3 text-primary" />
                            Pay
                          </Button>
                        )}
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          disabled={busyId === c.id}
                          onClick={() => void handleDeleteCommitment(c.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Recent Expenses &amp; Deductions</CardTitle>
                <CardDescription>
                  Use Transactions for full edit, delete &amp; date-range filters
                </CardDescription>
              </div>
              <Link
                href="/transactions"
                className="text-xs font-medium text-highlight hover:underline"
              >
                Manage All
              </Link>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-xs text-muted-foreground">Loading...</p>
              ) : outflows.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
                  No expenses or deductions recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {outflows.slice(0, 10).map((tx) => (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0"
                    >
                      <div>
                        <p className="text-xs font-medium">
                          {tx.merchant || tx.category_name}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {tx.occurred_on} &bull; {tx.category_name}
                          {tx.type === "deduction" ? " (Deduction)" : ""}
                        </p>
                      </div>
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          tx.type === "deduction"
                            ? "text-highlight"
                            : "text-destructive"
                        }`}
                      >
                        - {formatCurrency(tx.amount, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog
        open={commitmentModal}
        onOpenChange={setCommitmentModal}
        title="Add Fixed Commitment"
      >
        <form onSubmit={(e) => void handleCreateCommitment(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Title
            </label>
            <Input
              required
              value={billTitle}
              onChange={(e) => setBillTitle(e.target.value)}
              placeholder="e.g. House Rent, Electricity Bill"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Amount ({snap?.currency_symbol || "₹"})
              </label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={billAmt}
                onChange={(e) => setBillAmt(e.target.value)}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Next Due Date
              </label>
              <Input
                type="date"
                required
                value={billDueDate}
                onChange={(e) => setBillDueDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Frequency
              </label>
              <select
                value={billFrequency}
                onChange={(e) => setBillFrequency(e.target.value)}
                className="flex h-9 w-full rounded-xl border border-input bg-background/80 px-2.5 text-sm"
              >
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
                <option value="quarterly">Quarterly</option>
                <option value="yearly">Yearly</option>
                <option value="one_time">One-Time</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCommitmentModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit">Save Commitment</Button>
          </div>
        </form>
      </Dialog>
    </AppShell>
  );
}
