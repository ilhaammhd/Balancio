"use client";

import * as React from "react";
import { Check, Plus, Receipt, Trash2, Wallet } from "lucide-react";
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
import type { Commitment, IncomeRecord } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

export default function MyFinancesPage() {
  const { dashboard, dataVersion, notifyDataMutated, askAccountant } =
    useFinance();

  const [incomeList, setIncomeList] = React.useState<IncomeRecord[]>([]);
  const [commitments, setCommitments] = React.useState<Commitment[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [incomeModal, setIncomeModal] = React.useState(false);
  const [sourceName, setSourceName] = React.useState("Monthly Salary");
  const [incomeAmt, setIncomeAmt] = React.useState("");
  const [incomeDate, setIncomeDate] = React.useState(() =>
    new Date().toISOString().slice(0, 10),
  );

  const [commitmentModal, setCommitmentModal] = React.useState(false);
  const [billTitle, setBillTitle] = React.useState("");
  const [billAmt, setBillAmt] = React.useState("");
  const [billDueDate, setBillDueDate] = React.useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [billFrequency, setBillFrequency] = React.useState("monthly");
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    try {
      const [inc, com] = await Promise.all([
        api.listIncome(),
        api.listCommitments(),
      ]);
      setIncomeList(inc);
      setCommitments(com);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataVersion]);

  async function handleRecordIncome(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number.parseFloat(incomeAmt);
    if (!Number.isFinite(amt) || amt <= 0) return;
    await api.createIncome({
      source_name: sourceName.trim() || "Salary",
      amount: amt,
      received_date: incomeDate,
      is_recurring_salary: true,
      record_transaction: true,
    });
    setIncomeAmt("");
    setIncomeModal(false);
    notifyDataMutated();
  }

  async function handleCreateCommitment(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number.parseFloat(billAmt);
    if (!billTitle.trim() || !Number.isFinite(amt) || amt <= 0) return;
    const dueDay = Number.parseInt(billDueDate.slice(8, 10), 10) || 1;
    await api.createCommitment({
      title: billTitle.trim(),
      amount: amt,
      category_name: "Bills & Commitments",
      due_day: dueDay,
      next_due_date: billDueDate,
      frequency: billFrequency,
      reserve_in_safe_spend: true,
    });
    setBillTitle("");
    setBillAmt("");
    setCommitmentModal(false);
    notifyDataMutated();
  }

  async function handlePay(id: string) {
    setBusyId(id);
    try {
      await api.payCommitment(id, true);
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

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">My Finances</h1>
            <p className="text-xs text-muted-foreground">
              Manage salary receipts, fixed commitments, and see how discretionary cash is computed.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setIncomeModal(true)}
            >
              <Wallet className="h-3.5 w-3.5 text-emerald-500" />
              Record Salary / Income
            </Button>
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => setCommitmentModal(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Commitment
            </Button>
          </div>
        </div>

        {/* Transparent Safe-Spend Equation */}
        {snap && (
          <Card className="border-primary/20">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Deterministic Safe-Spend Breakdown</CardTitle>
                  <CardDescription>
                    Actual balance minus upcoming commitments and protected savings reserves
                  </CardDescription>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    askAccountant("I received my salary. Help me allocate it.")
                  }
                >
                  Ask AI to Plan Allocation
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-border bg-background/50 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    1. Actual Recorded Balance
                  </p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums">
                    {formatCurrency(snap.recorded_balance, currency)}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background/50 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    2. Reserved Commitments
                  </p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-amber-500">
                    - {formatCurrency(snap.reserved_commitments, currency)}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background/50 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    3. Protected Savings Reserves
                  </p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-500">
                    - {formatCurrency(snap.protected_savings_reserved, currency)}
                  </p>
                </div>
                <div className="rounded-lg border border-primary/30 bg-primary/10 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    = Discretionary ({snap.days_until_payday}d)
                  </p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                    {formatCurrency(snap.discretionary_remaining, currency)}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Commitments Table */}
          <Card>
            <CardHeader>
              <CardTitle>Fixed Commitments &amp; Bills</CardTitle>
              <CardDescription>
                Marking a commitment paid records the expense and advances its next due date without double-counting.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-xs text-muted-foreground">Loading commitments...</p>
              ) : commitments.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                  No commitments added yet.
                </p>
              ) : (
                <div className="divide-y divide-border/70">
                  {commitments.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Receipt className="h-4 w-4 shrink-0 text-amber-500" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-xs font-semibold">
                              {c.title}
                            </p>
                            <Badge variant="outline" className="text-[10px]">
                              {c.frequency}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            Next due: {c.next_due_date} &bull; {c.status}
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
                            <Check className="h-3 w-3 text-emerald-500" />
                            Pay
                          </Button>
                        )}
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          disabled={busyId === c.id}
                          onClick={() => void handleDeleteCommitment(c.id)}
                          aria-label={`Delete ${c.title}`}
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

          {/* Income History */}
          <Card>
            <CardHeader>
              <CardTitle>Salary &amp; Income History</CardTitle>
              <CardDescription>
                Variable or fixed monthly salary receipts linked directly to your cash balance
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-xs text-muted-foreground">Loading income records...</p>
              ) : incomeList.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                  No salary receipts logged yet.
                </p>
              ) : (
                <div className="divide-y divide-border/70">
                  {incomeList.map((inc) => (
                    <div
                      key={inc.id}
                      className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div>
                        <p className="text-xs font-semibold">{inc.source_name}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {inc.received_date}
                        </p>
                      </div>
                      <span className="font-mono text-xs font-semibold tabular-nums text-emerald-500">
                        + {formatCurrency(inc.amount, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Record Income Modal */}
      <Dialog
        open={incomeModal}
        onOpenChange={setIncomeModal}
        title="Record Salary / Income"
        description="Creates an income record and credits your actual balance without double-counting."
      >
        <form onSubmit={(e) => void handleRecordIncome(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Source
            </label>
            <Input
              required
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Amount ({snap?.currency_symbol || "₹"})
              </label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={incomeAmt}
                onChange={(e) => setIncomeAmt(e.target.value)}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Received Date
              </label>
              <Input
                type="date"
                required
                value={incomeDate}
                onChange={(e) => setIncomeDate(e.target.value)}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIncomeModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit">Record Income</Button>
          </div>
        </form>
      </Dialog>

      {/* Add Commitment Modal */}
      <Dialog
        open={commitmentModal}
        onOpenChange={setCommitmentModal}
        title="Add Fixed Commitment"
        description="Upcoming commitments are reserved automatically from discretionary safe spend."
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
                className="flex h-9 w-full rounded-lg border border-input bg-background/80 px-2.5 text-sm"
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

