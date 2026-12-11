"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { Category, Transaction, WalletAccount } from "@/lib/types";
import { cn, localIsoDate } from "@/lib/utils";

interface TransactionModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingTx?: Transaction | null;
  defaultType?: "income" | "expense" | "deduction";
  onSaved?: () => void;
}

const FALLBACK_EXPENSE_CATEGORIES = [
  "Food",
  "Travel",
  "Shopping",
  "Bills",
  "Rent",
  "Healthcare",
  "Subscriptions",
  "Loan Repayment",
  "Bank Charges",
  "Other",
];

const FALLBACK_INCOME_CATEGORIES = ["Salary", "Other Income", "Other"];

export function TransactionModal({
  open,
  onOpenChange,
  editingTx,
  defaultType = "expense",
  onSaved,
}: TransactionModalProps) {
  const { notifyDataMutated, dashboard, showToast } = useFinance();
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [wallets, setWallets] = React.useState<WalletAccount[]>([]);
  const [walletId, setWalletId] = React.useState<string>("");
  const [type, setType] = React.useState<"income" | "expense" | "deduction">(
    defaultType,
  );
  const [amount, setAmount] = React.useState("");
  const [categoryName, setCategoryName] = React.useState("Food");
  const [occurredOn, setOccurredOn] = React.useState(() =>
    localIsoDate(),
  );
  const [merchant, setMerchant] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [addingCustomCat, setAddingCustomCat] = React.useState(false);
  const [customCatName, setCustomCatName] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    void api
      .listCategories()
      .then(setCategories)
      .catch(() => {});
    void api
      .listWallets()
      .then((ws) => {
        setWallets(ws);
        if (editingTx?.wallet_id && ws.some((w) => w.id === editingTx.wallet_id)) {
          setWalletId(editingTx.wallet_id);
        } else {
          const def =
            ws.find((w) => w.is_default && w.kind !== "credit_card") ||
            ws.find((w) => w.kind !== "credit_card") ||
            ws[0];
          setWalletId(def?.id || "");
        }
      })
      .catch(() => {});

    if (editingTx) {
      setType(editingTx.type);
      setAmount(editingTx.amount);
      setCategoryName(editingTx.category_name);
      setOccurredOn(editingTx.occurred_on);
      setMerchant(editingTx.merchant || "");
      setNotes(editingTx.notes || "");
    } else {
      setType(defaultType);
      setAmount("");
      setCategoryName(
        defaultType === "income"
          ? "Salary"
          : defaultType === "deduction"
            ? "Bank Charges"
            : "Food",
      );
      setOccurredOn(localIsoDate());
      setMerchant("");
      setNotes("");
    }
    setAddingCustomCat(false);
    setCustomCatName("");
    setError(null);
  }, [open, editingTx, defaultType]);

  const categoryOptions = React.useMemo(() => {
    const targetKind = type === "income" ? "income" : "expense";
    const fallback =
      targetKind === "income"
        ? FALLBACK_INCOME_CATEGORIES
        : FALLBACK_EXPENSE_CATEGORIES;
    const fromDb = categories
      .filter((c) => c.kind === "both" || c.kind === targetKind)
      .map((c) => c.name);
    return Array.from(new Set([...fromDb, ...fallback]));
  }, [categories, type]);

  async function handleAddCustomCategory() {
    const cleaned = customCatName.trim();
    if (!cleaned) return;
    try {
      const created = await api.createCategory({
        name: cleaned,
        kind: type === "income" ? "income" : "expense",
      });
      setCategories((prev) => [...prev, created]);
      setCategoryName(created.name);
      setCustomCatName("");
      setAddingCustomCat(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add category.");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const numeric = Number.parseFloat(amount);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setError("Please enter a valid positive amount.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (editingTx) {
        await api.updateTransaction(editingTx.id, {
          type,
          amount: numeric,
          category_name: categoryName,
          occurred_on: occurredOn,
          wallet_id: walletId || null,
          merchant: merchant.trim(),
          notes: notes.trim(),
        });
        showToast("Transaction updated — balances recalculated.");
      } else {
        await api.createTransaction({
          type,
          amount: numeric,
          category_name: categoryName,
          occurred_on: occurredOn,
          wallet_id: walletId || null,
          merchant: merchant.trim() || undefined,
          notes: notes.trim() || undefined,
        });
        const label =
          type === "income"
            ? "Income"
            : type === "deduction"
              ? "Deduction"
              : "Expense";
        showToast(`${label} saved — available balance and metrics updated.`);
      }
      notifyDataMutated();
      onSaved?.();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save transaction.");
    } finally {
      setSaving(false);
    }
  }

  const symbol = dashboard?.snapshot.currency_symbol || "₹";

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editingTx ? "Edit Transaction" : "Record Transaction"}
      description="All balances, daily spending, and monthly metrics recalculate automatically."
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => {
              setType("expense");
              if (categoryName === "Salary" || categoryName === "Other Income") {
                setCategoryName("Food");
              }
            }}
            className={`rounded-xl border px-2.5 py-2 text-xs font-medium transition-all ${
              type === "expense"
                ? "border-destructive/50 bg-destructive/15 text-destructive"
                : "border-border bg-card/70 text-muted-foreground hover:text-foreground"
            }`}
          >
            Expense
          </button>
          <button
            type="button"
            onClick={() => {
              setType("deduction");
              if (categoryName === "Salary" || categoryName === "Other Income") {
                setCategoryName("Bank Charges");
              }
            }}
            className={`rounded-xl border px-2.5 py-2 text-xs font-medium transition-all ${
              type === "deduction"
                ? "border-highlight/50 bg-highlight/15 text-highlight"
                : "border-border bg-card/70 text-muted-foreground hover:text-foreground"
            }`}
          >
            Deduction
          </button>
          <button
            type="button"
            onClick={() => {
              setType("income");
              setCategoryName("Salary");
            }}
            className={`rounded-xl border px-2.5 py-2 text-xs font-medium transition-all ${
              type === "income"
                ? "border-primary/60 bg-primary/20 text-primary"
                : "border-border bg-card/70 text-muted-foreground hover:text-foreground"
            }`}
          >
            Income
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Amount ({symbol})
            </label>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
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
              value={occurredOn}
              onChange={(e) => setOccurredOn(e.target.value)}
            />
          </div>
        </div>

        <div className="space-y-3">
          {wallets.length > 0 && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                {type === "income" ? "Deposit Into Account" : "Paid From Account"}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {wallets
                  .filter((w) => !(type === "income" && w.kind === "credit_card"))
                  .map((w) => {
                    const active = walletId === w.id;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => setWalletId(w.id)}
                        className={cn(
                          "rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition-colors",
                          active
                            ? "border-[#0E3B2E] bg-[#E6EFE9] text-[#0E3B2E] dark:border-white dark:bg-white dark:text-black"
                            : "border-border bg-card text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {w.name}
                      </button>
                    );
                  })}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-muted-foreground">
                Category
              </label>
              <button
                type="button"
                onClick={() => setAddingCustomCat((v) => !v)}
                className="flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline"
              >
                <Plus className="h-3 w-3" /> Custom
              </button>
            </div>
            <select
              value={categoryName}
              onChange={(e) => setCategoryName(e.target.value)}
              className="flex h-10 w-full rounded-[12px] border border-input bg-background px-3.5 text-xs text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              {type === "income" ? "Source" : "Merchant / Payee"}
            </label>
            <Input
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
              placeholder={
                type === "income"
                  ? "Employer / Freelance"
                  : type === "deduction"
                    ? "Bank / Lender / Tax"
                    : "Zomato, Amazon, Landlord..."
              }
            />
          </div>
        </div>

        {addingCustomCat && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-background/50 p-2.5">
            <Input
              value={customCatName}
              onChange={(e) => setCustomCatName(e.target.value)}
              placeholder="New category name..."
              className="h-8 text-xs"
            />
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs"
              onClick={() => void handleAddCustomCategory()}
            >
              Add
            </Button>
          </div>
        )}

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">
            Description (optional)
          </label>
          <Input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Brief description"
          />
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
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving
              ? "Saving..."
              : editingTx
                ? "Save Changes"
                : type === "income"
                  ? "Save Income"
                  : type === "deduction"
                    ? "Save Deduction"
                    : "Save Expense"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
