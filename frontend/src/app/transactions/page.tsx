"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { TransactionModal } from "@/components/finance/transaction-modal";
import { AppShell } from "@/components/layout/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { Category, Transaction } from "@/lib/types";
import { formatCurrency } from "@/lib/utils";

function TransactionsContent() {
  const searchParams = useSearchParams();
  const urlSearch = searchParams.get("search") || "";

  const {
    dashboard,
    dataVersion,
    notifyDataMutated,
    activeMonth,
    showToast,
  } = useFinance();

  const [transactions, setTransactions] = React.useState<Transaction[]>([]);
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [search, setSearch] = React.useState(urlSearch);

  React.useEffect(() => {
    setSearch(urlSearch);
  }, [urlSearch]);
  const [typeFilter, setTypeFilter] = React.useState("all");
  const [categoryFilter, setCategoryFilter] = React.useState("all");
  const [monthFilter, setMonthFilter] = React.useState(activeMonth);
  const [startDate, setStartDate] = React.useState("");
  const [endDate, setEndDate] = React.useState("");

  const [modalOpen, setModalOpen] = React.useState(false);
  const [modalDefaultType, setModalDefaultType] = React.useState<
    "income" | "expense" | "deduction"
  >("expense");
  const [editingTx, setEditingTx] = React.useState<Transaction | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Transaction | null>(
    null,
  );
  const [deleting, setDeleting] = React.useState(false);

  React.useEffect(() => {
    setMonthFilter(activeMonth);
  }, [activeMonth]);

  // Debounce free-text search so we don't re-query the ledger on every keystroke.
  const [debouncedSearch, setDebouncedSearch] = React.useState(search);
  React.useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  // Categories rarely change; load them independently of filters.
  React.useEffect(() => {
    let active = true;
    void api
      .listCategories()
      .then((cats) => {
        if (active) setCategories(cats);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [dataVersion]);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listTransactions({
        search: debouncedSearch.trim() || undefined,
        type: typeFilter,
        category_name: categoryFilter,
        month: startDate || endDate ? undefined : monthFilter || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
      })
      .then((txs) => {
        // Ignore stale responses from an older filter combination.
        if (active) setTransactions(txs);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    debouncedSearch,
    typeFilter,
    categoryFilter,
    monthFilter,
    startDate,
    endDate,
    dataVersion,
  ]);

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteTransaction(deleteTarget.id);
      setDeleteTarget(null);
      showToast("Transaction deleted — balance recalculated.");
      notifyDataMutated();
    } finally {
      setDeleting(false);
    }
  }

  const currency = dashboard?.snapshot.currency_code || "INR";

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Transactions
            </h1>
            <p className="text-xs text-muted-foreground">
              Record salary credits, deductions, and daily expenses with instant recalculation.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => {
                setEditingTx(null);
                setModalDefaultType("income");
                setModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Income
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => {
                setEditingTx(null);
                setModalDefaultType("expense");
                setModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Expense
            </Button>
          </div>
        </div>

        {/* Filters */}
        <Card>
          <CardContent className="grid grid-cols-2 gap-2.5 p-3.5">
            <div className="relative col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search merchant, source, or notes..."
                aria-label="Search transactions"
                className="pl-9 text-xs"
              />
            </div>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filter by type"
              className="h-10 rounded-[12px] border border-input bg-background px-3 text-xs"
            >
              <option value="all">All Types</option>
              <option value="income">Income Only</option>
              <option value="expense">Expenses Only</option>
              <option value="deduction">Deductions Only</option>
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter by category"
              className="h-10 rounded-[12px] border border-input bg-background px-3 text-xs"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
            <Input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              aria-label="Start date"
              title="From date"
              className="text-xs"
            />
            <div className="flex gap-1.5">
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label="End date"
                title="To date"
                className="text-xs"
              />
              {(startDate || endDate || monthFilter) && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 px-2.5 text-xs"
                  onClick={() => {
                    setStartDate("");
                    setEndDate("");
                    setMonthFilter("");
                  }}
                >
                  All
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Ledger Table */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-sm">
              Ledger Entries ({transactions.length})
            </CardTitle>
            {!startDate && !endDate && (
              <input
                type="month"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="h-8 rounded-lg border border-input bg-background/80 px-2.5 text-xs"
              />
            )}
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Loading transactions...
              </p>
            ) : transactions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                No matching transactions found for the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="pb-2.5 font-medium">Date</th>
                      <th className="pb-2.5 font-medium">Merchant / Source</th>
                      <th className="pb-2.5 font-medium">Category</th>
                      <th className="pb-2.5 font-medium">Type</th>
                      <th className="pb-2.5 text-right font-medium">Amount</th>
                      <th className="pb-2.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {transactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-secondary/25">
                        <td className="py-3 pr-4 font-mono text-muted-foreground">
                          {tx.occurred_on}
                        </td>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-foreground">
                            {tx.merchant || tx.category_name}
                          </p>
                          {tx.wallet_name && (
                            <p className="text-[10px] font-medium text-muted-foreground">
                              {tx.wallet_name}
                            </p>
                          )}
                          {tx.notes && (
                            <p className="text-[11px] text-muted-foreground">
                              {tx.notes}
                            </p>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-muted-foreground">
                          {tx.category_name}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              tx.type === "income"
                                ? "default"
                                : tx.type === "deduction"
                                  ? "warning"
                                  : "outline"
                            }
                            className="text-[10px]"
                          >
                            {tx.type}
                          </Badge>
                        </td>
                        <td
                          className={`py-3 pr-4 text-right font-mono font-semibold tabular-nums ${
                            tx.type === "income"
                              ? "text-primary"
                              : tx.type === "deduction"
                                ? "text-highlight"
                                : "text-destructive"
                          }`}
                        >
                          {tx.type === "income" ? "+ " : "- "}
                          {formatCurrency(tx.amount, currency)}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => {
                                setEditingTx(tx);
                                setModalDefaultType(tx.type);
                                setModalOpen(true);
                              }}
                              aria-label="Edit transaction"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive"
                              onClick={() => setDeleteTarget(tx)}
                              aria-label="Delete transaction"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <TransactionModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        editingTx={editingTx}
        defaultType={modalDefaultType}
      />

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Transaction"
        description="Deleting this entry immediately recalculates your balance and spending metrics."
      >
        <div className="space-y-4">
          {deleteTarget && (
            <div className="rounded-lg border border-border bg-background/50 p-3 text-xs">
              <p className="font-medium">
                {deleteTarget.merchant || deleteTarget.category_name}
              </p>
              <p className="mt-1 font-mono text-muted-foreground">
                {deleteTarget.occurred_on} &bull;{" "}
                {formatCurrency(deleteTarget.amount, currency)}
              </p>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting ? "Deleting..." : "Confirm Delete"}
            </Button>
          </div>
        </div>
      </Dialog>
    </AppShell>
  );
}

export default function TransactionsPage() {
  return (
    <React.Suspense
      fallback={
        <AppShell>
          <p className="py-6 text-xs text-muted-foreground">
            Loading transactions...
          </p>
        </AppShell>
      }
    >
      <TransactionsContent />
    </React.Suspense>
  );
}
