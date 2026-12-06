"use client";

import * as React from "react";
import { Plus, TrendingUp, Wallet } from "lucide-react";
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
import type { IncomeRecord, Transaction } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

export default function IncomePage() {
  const {
    dashboard,
    dataVersion,
    notifyDataMutated,
    openTxModal,
    askAccountant,
    showToast,
  } = useFinance();

  const [incomeRecords, setIncomeRecords] = React.useState<IncomeRecord[]>([]);
  const [incomeTxs, setIncomeTxs] = React.useState<Transaction[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [salaryModal, setSalaryModal] = React.useState(false);
  const [sourceName, setSourceName] = React.useState("Monthly Salary");
  const [amount, setAmount] = React.useState("");
  const [receivedDate, setReceivedDate] = React.useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [notes, setNotes] = React.useState("");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [recs, txs] = await Promise.all([
        api.listIncome(),
        api.listTransactions({ type: "income" }),
      ]);
      setIncomeRecords(recs);
      setIncomeTxs(txs);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load, dataVersion]);

  async function handleSaveSalary(e: React.FormEvent) {
    e.preventDefault();
    const val = Number.parseFloat(amount);
    if (!Number.isFinite(val) || val <= 0) return;
    await api.createIncome({
      source_name: sourceName.trim() || "Monthly Salary",
      amount: val,
      received_date: receivedDate,
      is_recurring_salary: true,
      record_transaction: true,
      notes: notes.trim() || undefined,
    });
    setAmount("");
    setNotes("");
    setSalaryModal(false);
    showToast("Salary credit recorded — available balance updated.");
    notifyDataMutated();
  }

  const snap = dashboard?.snapshot;
  const currency = snap?.currency_code || "INR";

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Income &amp; Salary</h1>
            <p className="text-xs text-muted-foreground">
              Record salary credits, freelance inflows, and track payday runway.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSalaryModal(true)}
            >
              <Wallet className="mr-1.5 h-3.5 w-3.5 text-highlight" />
              Record Salary Credit
            </Button>
            <Button size="sm" onClick={() => openTxModal("income")}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Add Income
            </Button>
          </div>
        </div>

        {snap && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Card variant="glass">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Income This Month
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-mono text-2xl font-semibold tabular-nums text-primary">
                  {formatCurrency(snap.monthly_income, currency)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Next Payday
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-mono text-2xl font-semibold tabular-nums">
                  {snap.days_until_payday} days
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Target date: {snap.effective_payday}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Monthly Net Savings
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-mono text-2xl font-semibold tabular-nums text-highlight">
                  {formatCurrency(snap.monthly_net_savings, currency)}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    askAccountant("I received my salary. Help me allocate it.")
                  }
                  className="mt-1 text-[11px] font-medium text-primary hover:underline"
                >
                  Ask Balancio how to allocate &rarr;
                </button>
              </CardContent>
            </Card>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Salary Schedule Credits</CardTitle>
              <CardDescription>
                Structured salary records linked to your main cash balance
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-xs text-muted-foreground">Loading...</p>
              ) : incomeRecords.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
                  No salary credits recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {incomeRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="flex items-center justify-between py-3 first:pt-0 last:pb-0"
                    >
                      <div>
                        <p className="text-xs font-medium">{rec.source_name}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {rec.received_date}
                        </p>
                      </div>
                      <span className="font-mono text-xs font-semibold tabular-nums text-primary">
                        + {formatCurrency(rec.amount, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>All Income Transactions</CardTitle>
              <CardDescription>
                Every recorded income entry across sources
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-xs text-muted-foreground">Loading...</p>
              ) : incomeTxs.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
                  No income transactions recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {incomeTxs.map((tx) => (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between py-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
                          <TrendingUp className="h-3.5 w-3.5" />
                        </span>
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="text-xs font-medium">
                              {tx.merchant || tx.category_name}
                            </p>
                            <Badge variant="outline" className="text-[10px]">
                              {tx.category_name}
                            </Badge>
                          </div>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {tx.occurred_on}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-semibold tabular-nums text-primary">
                        + {formatCurrency(tx.amount, currency)}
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
        open={salaryModal}
        onOpenChange={setSalaryModal}
        title="Record Salary Credit"
        description="Credits your Available Balance immediately without double-counting."
      >
        <form onSubmit={(e) => void handleSaveSalary(e)} className="space-y-4">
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
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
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
                value={receivedDate}
                onChange={(e) => setReceivedDate(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Description (optional)
            </label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. December salary credit"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setSalaryModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit">Save Salary Credit</Button>
          </div>
        </form>
      </Dialog>
    </AppShell>
  );
}
