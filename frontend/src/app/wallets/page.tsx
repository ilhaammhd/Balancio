"use client";

import * as React from "react";
import {
  ArrowLeftRight,
  Banknote,
  Check,
  CreditCard,
  Landmark,
  Pencil,
  Plus,
  Smartphone,
  Trash2,
  Wallet,
} from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { api } from "@/lib/api";
import type {
  WalletAccount,
  WalletKind,
  WalletSummaryItem,
  WalletTransfer,
} from "@/lib/types";
import { cn, formatCurrency, localIsoDate } from "@/lib/utils";

function walletKindIcon(kind: WalletKind) {
  if (kind === "bank") return Landmark;
  if (kind === "cash") return Banknote;
  if (kind === "credit_card") return CreditCard;
  return Smartphone;
}

function walletKindLabel(kind: WalletKind): string {
  if (kind === "bank") return "Bank / UPI";
  if (kind === "cash") return "Cash in Hand";
  if (kind === "credit_card") return "Credit Card";
  return "Digital Wallet";
}

export default function WalletsPage() {
  const { dashboard, activeMonth, dataVersion, notifyDataMutated, showToast } =
    useFinance();
  const currency = dashboard?.snapshot.currency_code || "INR";
  const sym = dashboard?.snapshot.currency_symbol || "₹";

  const [summaries, setSummaries] = React.useState<WalletSummaryItem[]>([]);
  const [transfers, setTransfers] = React.useState<WalletTransfer[]>([]);
  const [liquidBalance, setLiquidBalance] = React.useState("0.00");
  const [cardDueTotal, setCardDueTotal] = React.useState("0.00");
  const [netBalance, setNetBalance] = React.useState("0.00");
  const [loading, setLoading] = React.useState(true);

  // Add / Edit Wallet modal state
  const [walletModalOpen, setWalletModalOpen] = React.useState(false);
  const [editingWallet, setEditingWallet] = React.useState<WalletAccount | null>(
    null,
  );
  const [wName, setWName] = React.useState("");
  const [wKind, setWKind] = React.useState<WalletKind>("bank");
  const [wOpening, setWOpening] = React.useState("0");
  const [wCreditLimit, setWCreditLimit] = React.useState("50000");
  const [wDueDay, setWDueDay] = React.useState("5");
  const [wIsDefault, setWIsDefault] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  // Transfer / Pay Credit Card modal state
  const [transferModalOpen, setTransferModalOpen] = React.useState(false);
  const [fromId, setFromId] = React.useState("");
  const [toId, setToId] = React.useState("");
  const [trAmount, setTrAmount] = React.useState("");
  const [trDate, setTrDate] = React.useState(() => localIsoDate());
  const [trNote, setTrNote] = React.useState("");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getWalletsOverview(activeMonth);
      setSummaries(res.summaries);
      setTransfers(res.transfers);
      setLiquidBalance(res.liquid_cash_balance);
      setCardDueTotal(res.credit_card_due_total);
      setNetBalance(res.net_available_balance);
    } finally {
      setLoading(false);
    }
  }, [activeMonth]);

  React.useEffect(() => {
    void load();
  }, [load, dataVersion]);

  function openNewWalletModal(defaultKind: WalletKind = "bank") {
    setEditingWallet(null);
    setWKind(defaultKind);
    setWName(
      defaultKind === "credit_card"
        ? "HDFC / ICICI Card"
        : defaultKind === "cash"
          ? "Petty Cash"
          : defaultKind === "digital_wallet"
            ? "UPI Lite / Paytm"
            : "",
    );
    setWOpening("0");
    setWCreditLimit("50000");
    setWDueDay("5");
    setWIsDefault(false);
    setWalletModalOpen(true);
  }

  function openEditWalletModal(w: WalletAccount) {
    setEditingWallet(w);
    setWKind(w.kind);
    setWName(w.name);
    setWOpening(w.opening_balance);
    setWCreditLimit(w.credit_limit || "50000");
    setWDueDay(w.due_day ? String(w.due_day) : "5");
    setWIsDefault(w.is_default);
    setWalletModalOpen(true);
  }

  function openTransferModal(preset?: {
    fromWalletId?: string;
    toWalletId?: string;
    amountStr?: string;
    note?: string;
  }) {
    const bank =
      summaries.find((s) => s.wallet.kind === "bank")?.wallet ||
      summaries.find((s) => s.wallet.kind !== "credit_card")?.wallet ||
      summaries[0]?.wallet;
    const cashOrCard =
      summaries.find((s) => s.wallet.id !== bank?.id)?.wallet || bank;

    setFromId(preset?.fromWalletId || bank?.id || "");
    setToId(preset?.toWalletId || cashOrCard?.id || "");
    setTrAmount(preset?.amountStr || "");
    setTrDate(localIsoDate());
    setTrNote(preset?.note || "");
    setTransferModalOpen(true);
  }

  async function handleSaveWallet(e: React.FormEvent) {
    e.preventDefault();
    if (!wName.trim()) return;
    setSaving(true);
    try {
      const openingNum = Number.parseFloat(wOpening) || 0;
      const limitNum =
        wKind === "credit_card" ? Number.parseFloat(wCreditLimit) || null : null;
      const dueNum =
        wKind === "credit_card" ? Number.parseInt(wDueDay, 10) || null : null;

      if (editingWallet) {
        await api.updateWallet(editingWallet.id, {
          name: wName.trim(),
          opening_balance: openingNum,
          credit_limit: limitNum,
          due_day: dueNum,
          is_default: wIsDefault,
        });
        showToast(`Updated ${wName.trim()}.`);
      } else {
        await api.createWallet({
          name: wName.trim(),
          kind: wKind,
          opening_balance: openingNum,
          credit_limit: limitNum,
          due_day: dueNum,
          is_default: wIsDefault,
        });
        showToast(`Added ${wName.trim()} account.`);
      }
      setWalletModalOpen(false);
      notifyDataMutated();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save account.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveTransfer(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number.parseFloat(trAmount);
    if (!fromId || !toId || fromId === toId || !Number.isFinite(amt) || amt <= 0) {
      showToast("Pick two different accounts and a positive amount.");
      return;
    }
    setSaving(true);
    try {
      await api.createWalletTransfer({
        from_wallet_id: fromId,
        to_wallet_id: toId,
        amount: amt,
        transferred_on: trDate,
        note: trNote.trim() || undefined,
      });
      setTransferModalOpen(false);
      notifyDataMutated();
      const dest = summaries.find((s) => s.wallet.id === toId)?.wallet;
      showToast(
        dest?.kind === "credit_card"
          ? `Paid ${formatCurrency(amt, currency)} toward ${dest.name} bill.`
          : `Transferred ${formatCurrency(amt, currency)} between accounts.`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Transfer failed.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteWallet(w: WalletAccount) {
    try {
      await api.deleteWallet(w.id);
      notifyDataMutated();
      showToast(`Removed ${w.name}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Cannot remove account.");
    }
  }

  async function handleDeleteTransfer(id: string) {
    await api.deleteWalletTransfer(id);
    notifyDataMutated();
    showToast("Transfer undone.");
  }

  const walletNameMap = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const s of summaries) m.set(s.wallet.id, s.wallet.name);
    return m;
  }, [summaries]);

  const nonCreditCount = summaries.filter(
    (s) => s.wallet.kind !== "credit_card",
  ).length;
  const defaultBank =
    summaries.find((s) => s.wallet.is_default && s.wallet.kind !== "credit_card")
      ?.wallet ||
    summaries.find((s) => s.wallet.kind !== "credit_card")?.wallet;

  return (
    <AppShell>
      <div className="space-y-4 pb-4">
        {/* Header & Quick Buttons */}
        <div className="solid-surface space-y-3 rounded-3xl p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-base font-bold tracking-tight text-foreground">
                Wallets &amp; Credit Cards
              </h1>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                Separate Bank/UPI, Cash in Hand, and Credit Card bills with zero double-counting.
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#0E3B2E] text-white dark:bg-white dark:text-black">
              <Wallet className="h-4 w-4" />
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              size="sm"
              className="h-9 gap-1.5 rounded-xl text-xs font-semibold"
              onClick={() => openNewWalletModal("bank")}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Account
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-9 gap-1.5 rounded-xl text-xs font-semibold"
              onClick={() => openTransferModal()}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Transfer / Pay Card
            </Button>
          </div>
        </div>

        {/* 2x2 Summary Bento */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="solid-surface rounded-2xl p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              Bank + Cash Liquid
            </p>
            <p className="mt-1 truncate font-mono text-sm font-bold tabular-nums text-foreground">
              {formatCurrency(liquidBalance, currency)}
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              Physical &amp; bank money
            </p>
          </div>

          <div className="solid-surface rounded-2xl p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              Credit Card Unpaid
            </p>
            <p className="mt-1 truncate font-mono text-sm font-bold tabular-nums text-foreground">
              {formatCurrency(cardDueTotal, currency)}
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              Owed across cards
            </p>
          </div>

          <div className="solid-surface rounded-2xl p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              Net Spendable
            </p>
            <p className="mt-1 truncate font-mono text-sm font-bold tabular-nums text-foreground">
              {formatCurrency(netBalance, currency)}
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              Liquid minus card due
            </p>
          </div>

          <div className="solid-surface rounded-2xl p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              Active Wallets
            </p>
            <p className="mt-1 truncate font-mono text-sm font-bold tabular-nums text-foreground">
              {summaries.length}
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              Bank, Cash &amp; Cards
            </p>
          </div>
        </div>

        {/* Accounts List */}
        {loading ? (
          <div className="solid-surface rounded-2xl p-6 text-center text-xs text-muted-foreground">
            Loading accounts...
          </div>
        ) : (
          <div className="space-y-2.5">
            {summaries.map((item) => {
              const { wallet } = item;
              const Icon = walletKindIcon(wallet.kind);
              const isCard = wallet.kind === "credit_card";
              const balNum = Number.parseFloat(item.current_balance) || 0;
              const utilNum = item.utilization_pct
                ? Number.parseFloat(item.utilization_pct)
                : 0;
              const highUtil = isCard && utilNum >= 30;

              return (
                <div
                  key={wallet.id}
                  className="solid-surface space-y-2.5 rounded-3xl p-3.5"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl",
                          isCard
                            ? "bg-amber-500/15 text-amber-900 dark:bg-neutral-800 dark:text-white"
                            : "bg-[#E6EFE9] text-[#0E3B2E] dark:bg-neutral-800 dark:text-white",
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-xs font-bold text-foreground">
                            {wallet.name}
                          </p>
                          {wallet.is_default && !isCard && (
                            <span className="rounded-full bg-[#E6EFE9] px-2 py-0.5 text-[9px] font-semibold text-[#0E3B2E] dark:bg-neutral-800 dark:text-white">
                              Default
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {walletKindLabel(wallet.kind)}
                          {isCard && wallet.due_day
                            ? ` · Due every ${wallet.due_day}th`
                            : ""}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-bold tabular-nums text-foreground">
                        {formatCurrency(
                          isCard ? Math.max(0, balNum) : balNum,
                          currency,
                        )}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {isCard
                          ? balNum > 0
                            ? "Unpaid card bill"
                            : "No bill due"
                          : "Available now"}
                      </p>
                    </div>
                  </div>

                  {/* Credit Card Utilization Bar */}
                  {isCard && wallet.credit_limit && (
                    <div className="space-y-1 rounded-2xl border border-border bg-secondary/35 p-2.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <span
                          className={cn(
                            "font-semibold",
                            highUtil
                              ? "text-amber-800 dark:text-white"
                              : "text-muted-foreground",
                          )}
                        >
                          {item.utilization_pct}% credit used
                          {highUtil ? " (keep under 30%)" : ""}
                        </span>
                        <span className="font-mono text-muted-foreground">
                          Avail:{" "}
                          {formatCurrency(item.available_credit || "0", currency)}{" "}
                          / {formatCurrency(wallet.credit_limit, currency)}
                        </span>
                      </div>
                      <Progress
                        value={Math.min(100, utilNum)}
                        className="h-1.5"
                      />
                    </div>
                  )}

                  {/* Monthly Inflow / Outflow & Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
                      {!isCard && (
                        <span>
                          +{formatCurrency(item.monthly_inflow, currency)} in
                        </span>
                      )}
                      <span>
                        -{formatCurrency(item.monthly_outflow, currency)} this mo
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isCard && balNum > 0 && defaultBank && (
                        <Button
                          size="sm"
                          className="h-7 gap-1 rounded-xl px-2.5 text-[11px] font-semibold"
                          onClick={() =>
                            openTransferModal({
                              fromWalletId: defaultBank.id,
                              toWalletId: wallet.id,
                              amountStr: item.current_balance,
                              note: `${wallet.name} bill payoff`,
                            })
                          }
                        >
                          <Check className="h-3 w-3" />
                          Pay Bill
                        </Button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditWalletModal(wallet)}
                        aria-label={`Edit ${wallet.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded-xl border border-border text-muted-foreground hover:text-foreground"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      {(isCard || nonCreditCount > 1) && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteWallet(wallet)}
                          aria-label={`Remove ${wallet.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-xl border border-border text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Recent Transfers & Card Payoffs */}
        {transfers.length > 0 && (
          <div className="solid-surface space-y-2.5 rounded-3xl p-4">
            <h2 className="text-xs font-bold tracking-tight text-foreground">
              Recent Transfers &amp; Card Payoffs ({transfers.length})
            </h2>
            <div className="space-y-2">
              {transfers.slice(0, 8).map((tr) => (
                <div
                  key={tr.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-secondary/30 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">
                      {walletNameMap.get(tr.from_wallet_id) || "Account"} &rarr;{" "}
                      {walletNameMap.get(tr.to_wallet_id) || "Account"}
                    </p>
                    <p className="truncate text-[10px] text-muted-foreground">
                      {tr.transferred_on}
                      {tr.note ? ` · ${tr.note}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono font-bold text-foreground">
                      {formatCurrency(tr.amount, currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteTransfer(tr.id)}
                      aria-label="Undo transfer"
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Account Bottom Sheet */}
      <Dialog
        open={walletModalOpen}
        onOpenChange={setWalletModalOpen}
        title={editingWallet ? `Edit ${editingWallet.name}` : "Add Wallet or Card"}
        description="Track separate Bank, Cash, Digital Wallet, or Credit Card balances."
      >
        <form onSubmit={(e) => void handleSaveWallet(e)} className="space-y-3">
          {!editingWallet && (
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "bank", label: "Bank / UPI" },
                  { id: "cash", label: "Cash Wallet" },
                  { id: "credit_card", label: "Credit Card" },
                  { id: "digital_wallet", label: "Digital Wallet" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setWKind(opt.id)}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors",
                    wKind === opt.id
                      ? "border-[#0E3B2E] bg-[#E6EFE9] text-[#0E3B2E] dark:border-white dark:bg-white dark:text-black"
                      : "border-border bg-card text-muted-foreground",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-foreground">
                Account Name
              </label>
              <Input
                required
                placeholder="e.g. SBI Savings / HDFC Card"
                value={wName}
                onChange={(e) => setWName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-foreground">
                {wKind === "credit_card"
                  ? `Starting Unpaid Bill (${sym})`
                  : `Opening Balance (${sym})`}
              </label>
              <Input
                type="number"
                step="0.01"
                value={wOpening}
                onChange={(e) => setWOpening(e.target.value)}
              />
            </div>
          </div>

          {wKind === "credit_card" ? (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-foreground">
                  Credit Limit ({sym})
                </label>
                <Input
                  type="number"
                  min="0"
                  step="100"
                  value={wCreditLimit}
                  onChange={(e) => setWCreditLimit(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-foreground">
                  Monthly Bill Due Day
                </label>
                <Input
                  type="number"
                  min="1"
                  max="31"
                  value={wDueDay}
                  onChange={(e) => setWDueDay(e.target.value)}
                />
              </div>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center gap-2 rounded-2xl border border-border bg-secondary/35 p-3 text-xs font-medium text-foreground">
              <input
                type="checkbox"
                checked={wIsDefault}
                onChange={(e) => setWIsDefault(e.target.checked)}
                className="h-4 w-4 rounded accent-[#0E3B2E]"
              />
              <span>Use as default account for quick expenses &amp; salary</span>
            </label>
          )}

          <Button
            type="submit"
            disabled={saving}
            className="h-10 w-full rounded-xl text-xs font-semibold"
          >
            {saving
              ? "Saving..."
              : editingWallet
                ? "Save Changes"
                : "Create Account"}
          </Button>
        </form>
      </Dialog>

      {/* Transfer / Pay Credit Card Bottom Sheet */}
      <Dialog
        open={transferModalOpen}
        onOpenChange={setTransferModalOpen}
        title="Transfer or Pay Credit Card"
        description="Moves money between accounts (or pays off a credit card bill) without double-counting monthly expenses."
      >
        <form onSubmit={(e) => void handleSaveTransfer(e)} className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-foreground">
                From Account
              </label>
              <select
                value={fromId}
                onChange={(e) => setFromId(e.target.value)}
                className="flex h-10 w-full rounded-[12px] border border-input bg-background px-3 text-xs text-foreground"
              >
                {summaries.map((s) => (
                  <option key={s.wallet.id} value={s.wallet.id}>
                    {s.wallet.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-foreground">
                To Account / Card
              </label>
              <select
                value={toId}
                onChange={(e) => setToId(e.target.value)}
                className="flex h-10 w-full rounded-[12px] border border-input bg-background px-3 text-xs text-foreground"
              >
                {summaries.map((s) => (
                  <option key={s.wallet.id} value={s.wallet.id}>
                    {s.wallet.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-foreground">
                Amount ({sym})
              </label>
              <Input
                required
                type="number"
                min="1"
                step="0.01"
                placeholder="0.00"
                value={trAmount}
                onChange={(e) => setTrAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-foreground">
                Date
              </label>
              <Input
                type="date"
                value={trDate}
                onChange={(e) => setTrDate(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-foreground">
              Note (optional)
            </label>
            <Input
              placeholder="e.g. ATM cash withdrawal / HDFC card bill payment"
              value={trNote}
              onChange={(e) => setTrNote(e.target.value)}
            />
          </div>

          <Button
            type="submit"
            disabled={saving}
            className="h-10 w-full rounded-xl text-xs font-semibold"
          >
            {saving ? "Recording..." : "Confirm Transfer"}
          </Button>
        </form>
      </Dialog>
    </AppShell>
  );
}
