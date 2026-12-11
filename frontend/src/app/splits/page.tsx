"use client";

import * as React from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Plus,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { api } from "@/lib/api";
import type { Category, PeerDebt } from "@/lib/types";
import { cn, formatCurrency, localIsoDate } from "@/lib/utils";

type FilterTab = "active" | "lent" | "borrowed" | "settled";
type ModalMode = "single" | "split";

export default function SplitsPage() {
  const { dashboard, dataVersion, notifyDataMutated, showToast } = useFinance();
  const currency = dashboard?.snapshot.currency_code || "INR";
  const sym = dashboard?.snapshot.currency_symbol || "₹";

  const [debts, setDebts] = React.useState<PeerDebt[]>([]);
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [filter, setFilter] = React.useState<FilterTab>("active");

  // Create modal state
  const [createOpen, setCreateOpen] = React.useState(false);
  const [modalMode, setModalMode] = React.useState<ModalMode>("single");
  const [submitting, setSubmitting] = React.useState(false);

  // Single Lend / Borrow state
  const [direction, setDirection] = React.useState<"lent" | "borrowed">("lent");
  const [personName, setPersonName] = React.useState("");
  const [amountStr, setAmountStr] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [createdOn, setCreatedOn] = React.useState(() => localIsoDate());
  const [dueDate, setDueDate] = React.useState("");
  const [affectCash, setAffectCash] = React.useState(true);

  // Split Group Bill state
  const [splitTitle, setSplitTitle] = React.useState("");
  const [splitTotalStr, setSplitTotalStr] = React.useState("");
  const [splitCategory, setSplitCategory] = React.useState("Food");
  const [splitDate, setSplitDate] = React.useState(() => localIsoDate());
  const [splitDueDate, setSplitDueDate] = React.useState("");
  const [friendDraft, setFriendDraft] = React.useState("");
  const [friends, setFriends] = React.useState<string[]>([]);
  const [includeSelf, setIncludeSelf] = React.useState(true);

  // Settle / Partial Repayment modal state
  const [settleTarget, setSettleTarget] = React.useState<PeerDebt | null>(null);
  const [settleAmountStr, setSettleAmountStr] = React.useState("");
  const [settleNote, setSettleNote] = React.useState("");
  const [logBorrowedAsExpense, setLogBorrowedAsExpense] = React.useState(false);
  const [settleCategory, setSettleCategory] = React.useState("Food");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [peerList, catList] = await Promise.all([
        api.listPeerDebts(),
        api.listCategories(),
      ]);
      setDebts(peerList);
      setCategories(catList.filter((c) => c.kind !== "income"));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load, dataVersion]);

  function openCreateModal(mode: ModalMode, dir: "lent" | "borrowed" = "lent") {
    setModalMode(mode);
    setDirection(dir);
    setAffectCash(dir === "lent");
    setCreateOpen(true);
  }

  function handleDirectionSwitch(nextDir: "lent" | "borrowed") {
    setDirection(nextDir);
    setAffectCash(nextDir === "lent");
  }

  function addFriendFromDraft() {
    const parts = friendDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setFriends((prev) => {
      const lowerSet = new Set(prev.map((p) => p.toLowerCase()));
      const next = [...prev];
      for (const p of parts) {
        if (!lowerSet.has(p.toLowerCase())) {
          lowerSet.add(p.toLowerCase());
          next.push(p);
        }
      }
      return next;
    });
    setFriendDraft("");
  }

  function removeFriend(name: string) {
    setFriends((prev) => prev.filter((f) => f !== name));
  }

  async function handleCreateSingle(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number.parseFloat(amountStr);
    if (!personName.trim() || !Number.isFinite(amt) || amt <= 0) return;
    setSubmitting(true);
    try {
      await api.createPeerDebt({
        person_name: personName.trim(),
        direction,
        amount: amt,
        created_on: createdOn,
        due_date: dueDate || null,
        reason: reason.trim() || undefined,
        affect_cash_balance: affectCash,
      });
      setPersonName("");
      setAmountStr("");
      setReason("");
      setDueDate("");
      setCreateOpen(false);
      notifyDataMutated();
      showToast(
        direction === "lent"
          ? `Recorded ${formatCurrency(amt, currency)} lent.`
          : `Recorded ${formatCurrency(amt, currency)} owed.`,
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateSplit(e: React.FormEvent) {
    e.preventDefault();
    const pendingDrafts = friendDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const mergedFriends = [...friends];
    const existingLower = new Set(mergedFriends.map((f) => f.toLowerCase()));
    for (const p of pendingDrafts) {
      if (!existingLower.has(p.toLowerCase())) {
        existingLower.add(p.toLowerCase());
        mergedFriends.push(p);
      }
    }
    const total = Number.parseFloat(splitTotalStr);
    if (mergedFriends.length === 0 || !Number.isFinite(total) || total <= 0) {
      showToast("Enter total bill amount and at least 1 friend.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.createSplitBill({
        title: splitTitle.trim() || "Group Bill",
        total_amount: total,
        category_name: splitCategory || "Food",
        occurred_on: splitDate,
        friends: mergedFriends,
        include_self: includeSelf,
        due_date: splitDueDate || null,
      });
      setSplitTitle("");
      setSplitTotalStr("");
      setFriendDraft("");
      setFriends([]);
      setSplitDueDate("");
      setCreateOpen(false);
      notifyDataMutated();
      showToast(
        `Split across ${mergedFriends.length + (includeSelf ? 1 : 0)} people (${formatCurrency(res.per_person_amount, currency)} each).`,
      );
    } finally {
      setSubmitting(false);
    }
  }

  function openSettleSheet(debt: PeerDebt, fullByDefault: boolean) {
    setSettleTarget(debt);
    setSettleAmountStr(fullByDefault ? debt.remaining_amount : "");
    setSettleNote("");
    // If friend paid a bill on user's behalf (borrowed + affect_cash_balance === false),
    // offer to record user's share as an expense when paying them back!
    setLogBorrowedAsExpense(
      debt.direction === "borrowed" && !debt.affect_cash_balance,
    );
    setSettleCategory("Food");
  }

  async function handleQuickFullSettle(debt: PeerDebt) {
    // If borrowed without initial cash inflow, open the settle sheet so user can confirm expense logging
    if (debt.direction === "borrowed" && !debt.affect_cash_balance) {
      openSettleSheet(debt, true);
      return;
    }
    await api.settlePeerDebt(debt.id);
    notifyDataMutated();
    showToast(
      debt.direction === "lent"
        ? `${debt.person_name} marked settled — cash restored.`
        : `Paid back ${debt.person_name} — settled.`,
    );
  }

  async function handleConfirmSettle(e: React.FormEvent) {
    e.preventDefault();
    if (!settleTarget) return;
    const amt = Number.parseFloat(settleAmountStr);
    if (!Number.isFinite(amt) || amt <= 0) return;
    setSubmitting(true);
    try {
      const updated = await api.settlePeerDebt(settleTarget.id, {
        amount: amt,
        settled_on: localIsoDate(),
        note: settleNote.trim() || undefined,
        record_expense_category:
          settleTarget.direction === "borrowed" && logBorrowedAsExpense
            ? settleCategory
            : null,
      });
      setSettleTarget(null);
      notifyDataMutated();
      showToast(
        updated.status === "settled"
          ? `Fully settled with ${updated.person_name}.`
          : `Recorded ${formatCurrency(amt, currency)} partial payment (${formatCurrency(updated.remaining_amount, currency)} left).`,
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyReminder(debt: PeerDebt) {
    const amtFormatted = formatCurrency(debt.remaining_amount, currency);
    const reasonText = debt.reason ? ` for ${debt.reason}` : "";
    const dueText = debt.due_date ? ` (due ${debt.due_date})` : "";
    const msg = `Hi ${debt.person_name}, friendly reminder for ${amtFormatted}${reasonText}${dueText}. Please send via UPI whenever convenient. Thanks!`;
    try {
      await navigator.clipboard.writeText(msg);
      showToast(`Reminder copied for ${debt.person_name} (paste in WhatsApp/SMS).`);
    } catch {
      showToast(msg);
    }
  }

  async function handleDelete(id: string) {
    await api.deletePeerDebt(id);
    notifyDataMutated();
    showToast("Entry removed.");
  }

  const today = localIsoDate();
  const activeDebts = debts.filter((d) => d.status === "pending");
  const lentPending = activeDebts.filter((d) => d.direction === "lent");
  const borrowedPending = activeDebts.filter((d) => d.direction === "borrowed");

  const totalLent = lentPending.reduce(
    (s, d) => s + (Number.parseFloat(d.remaining_amount) || 0),
    0,
  );
  const totalBorrowed = borrowedPending.reduce(
    (s, d) => s + (Number.parseFloat(d.remaining_amount) || 0),
    0,
  );
  const netPosition = totalLent - totalBorrowed;

  // Per-person net rollup + quick friend suggestions
  const personNetMap = new Map<string, number>();
  const knownFriendNames: string[] = [];
  const seenLower = new Set<string>();
  for (const d of debts) {
    const key = d.person_name.trim();
    if (!key) continue;
    if (!seenLower.has(key.toLowerCase())) {
      seenLower.add(key.toLowerCase());
      knownFriendNames.push(key);
    }
    if (d.status === "pending") {
      const rem = Number.parseFloat(d.remaining_amount) || 0;
      const signed = d.direction === "lent" ? rem : -rem;
      personNetMap.set(key, (personNetMap.get(key) || 0) + signed);
    }
  }

  const filteredDebts = debts.filter((d) => {
    if (filter === "active") return d.status === "pending";
    if (filter === "lent") return d.status === "pending" && d.direction === "lent";
    if (filter === "borrowed")
      return d.status === "pending" && d.direction === "borrowed";
    return d.status === "settled";
  });

  // Live split preview math
  const draftFriendsForPreview = [
    ...friends,
    ...friendDraft
      .split(",")
      .map((s) => s.trim())
      .filter(
        (s) =>
          s.length > 0 &&
          !friends.some((f) => f.toLowerCase() === s.toLowerCase()),
      ),
  ];
  const previewTotal = Math.max(0, Number.parseFloat(splitTotalStr) || 0);
  const previewPeopleCount =
    draftFriendsForPreview.length + (includeSelf ? 1 : 0);
  const previewPerPerson =
    previewPeopleCount > 0 ? previewTotal / previewPeopleCount : 0;
  const previewFriendsOweTotal =
    previewPerPerson * draftFriendsForPreview.length;

  return (
    <AppShell>
      <div className="space-y-4 pb-4">
        {/* Header & Primary Actions */}
        <div className="solid-surface space-y-3 rounded-3xl p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-base font-bold tracking-tight text-foreground">
                Lend, Borrow &amp; Split
              </h1>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                Track friend IOUs &amp; group bills without inflating your monthly spending.
              </p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#0E3B2E] text-white dark:bg-white dark:text-black">
              <Users className="h-4 w-4" />
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              size="sm"
              className="h-9 gap-1.5 rounded-xl text-xs font-semibold"
              onClick={() => openCreateModal("single", "lent")}
            >
              <Plus className="h-3.5 w-3.5" />
              Lend / Borrow
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-9 gap-1.5 rounded-xl text-xs font-semibold"
              onClick={() => openCreateModal("split")}
            >
              <Users className="h-3.5 w-3.5" />
              Split Group Bill
            </Button>
          </div>
        </div>

        {/* 2x2 Summary Bento */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="solid-surface rounded-2xl p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-medium text-muted-foreground">
                Friends Owe You
              </p>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#0E3B2E] dark:text-white" />
            </div>
            <p className="mt-1 truncate font-mono text-sm font-bold tabular-nums text-foreground">
              {formatCurrency(totalLent, currency)}
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              {lentPending.length} active {lentPending.length === 1 ? "entry" : "entries"}
            </p>
          </div>

          <div className="solid-surface rounded-2xl p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-medium text-muted-foreground">
                You Owe Others
              </p>
              <ArrowDownLeft className="h-3.5 w-3.5 text-amber-700 dark:text-neutral-300" />
            </div>
            <p className="mt-1 truncate font-mono text-sm font-bold tabular-nums text-foreground">
              {formatCurrency(totalBorrowed, currency)}
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              Locked before safe spend
            </p>
          </div>

          <div className="solid-surface rounded-2xl p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              Net Position
            </p>
            <p className="mt-1 truncate font-mono text-sm font-bold tabular-nums text-foreground">
              {netPosition >= 0 ? "+" : "-"}
              {formatCurrency(Math.abs(netPosition), currency)}
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              {netPosition >= 0 ? "Net receivable" : "Net payable"}
            </p>
          </div>

          <div className="solid-surface rounded-2xl p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              Ledger Protection
            </p>
            <p className="mt-1 truncate text-xs font-bold text-foreground">
              Zero Expense Drift
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              60/30/10 stays accurate
            </p>
          </div>
        </div>

        {/* Per-Friend Net Strip */}
        {personNetMap.size > 0 && (
          <div className="solid-surface rounded-2xl p-3">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Net Balance by Person
            </p>
            <div className="flex flex-wrap gap-1.5">
              {Array.from(personNetMap.entries()).map(([person, net]) => (
                <span
                  key={person}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium",
                    net >= 0
                      ? "border-border bg-[#E6EFE9] text-[#0E3B2E] dark:border-white/15 dark:bg-neutral-800 dark:text-white"
                      : "border-amber-500/35 bg-amber-500/10 text-amber-900 dark:border-white/15 dark:bg-neutral-900 dark:text-neutral-200",
                  )}
                >
                  <span>{person}:</span>
                  <span className="font-mono font-semibold">
                    {net >= 0 ? "+" : "-"}
                    {formatCurrency(Math.abs(net), currency)}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Filter Tabs */}
        <div className="grid grid-cols-4 gap-1 rounded-2xl border border-border bg-secondary/45 p-1">
          {(
            [
              { id: "active", label: `Active (${activeDebts.length})` },
              { id: "lent", label: "Owes You" },
              { id: "borrowed", label: "You Owe" },
              { id: "settled", label: "Settled" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={cn(
                "truncate rounded-xl px-2 py-1.5 text-[11px] font-semibold transition-colors",
                filter === tab.id
                  ? "bg-[#0E3B2E] text-white shadow-sm dark:bg-white dark:text-black"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Entries List */}
        {loading ? (
          <div className="solid-surface rounded-2xl p-6 text-center text-xs text-muted-foreground">
            Loading your Lend &amp; Split ledger...
          </div>
        ) : filteredDebts.length === 0 ? (
          <div className="solid-surface flex flex-col items-center justify-center rounded-3xl p-7 text-center">
            <span className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl bg-secondary text-foreground">
              <CheckCircle2 className="h-5 w-5" />
            </span>
            <p className="text-xs font-semibold text-foreground">
              {filter === "settled"
                ? "No settled entries yet"
                : "All clear — no pending balances here"}
            </p>
            <p className="mt-1 max-w-[250px] text-[11px] leading-relaxed text-muted-foreground">
              Tap <strong>Lend / Borrow</strong> for a 1-on-1 IOU or{" "}
              <strong>Split Group Bill</strong> when you pay for dinner, trips, or cabs.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredDebts.map((debt) => {
              const principal = Number.parseFloat(debt.principal_amount) || 0;
              const settled = Number.parseFloat(debt.settled_amount) || 0;
              const remaining = Number.parseFloat(debt.remaining_amount) || 0;
              const paidPct =
                principal > 0 ? Math.min(100, Math.round((settled / principal) * 100)) : 0;
              const isOverdue =
                debt.status === "pending" &&
                Boolean(debt.due_date && debt.due_date < today);
              const isDueSoon =
                debt.status === "pending" &&
                Boolean(
                  debt.due_date &&
                    debt.due_date >= today &&
                    (Date.parse(debt.due_date) - Date.parse(today)) / 86_400_000 <= 3,
                );

              return (
                <div
                  key={debt.id}
                  className="solid-surface space-y-2.5 rounded-3xl p-3.5"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          "flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl text-xs font-bold uppercase",
                          debt.direction === "lent"
                            ? "bg-[#E6EFE9] text-[#0E3B2E] dark:bg-neutral-800 dark:text-white"
                            : "bg-amber-500/15 text-amber-900 dark:bg-neutral-900 dark:text-neutral-200",
                        )}
                      >
                        {debt.person_name.slice(0, 2)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-xs font-bold text-foreground">
                            {debt.person_name}
                          </p>
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                              debt.status === "settled"
                                ? "bg-secondary text-muted-foreground"
                                : debt.direction === "lent"
                                  ? "bg-[#E6EFE9] text-[#0E3B2E] dark:bg-neutral-800 dark:text-white"
                                  : "bg-amber-100 text-amber-900 dark:bg-neutral-900 dark:text-neutral-200",
                            )}
                          >
                            {debt.status === "settled"
                              ? "Settled"
                              : debt.direction === "lent"
                                ? "Owes You"
                                : "You Owe"}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {debt.reason ||
                            (debt.direction === "lent"
                              ? "Money lent"
                              : "Money owed")}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-bold tabular-nums text-foreground">
                        {formatCurrency(
                          debt.status === "settled" ? principal : remaining,
                          currency,
                        )}
                      </p>
                      {settled > 0 && debt.status === "pending" && (
                        <p className="text-[10px] text-muted-foreground">
                          of {formatCurrency(principal, currency)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Dates & Balance Mode Meta */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                    <span>Logged {debt.created_on}</span>
                    {debt.due_date && (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium",
                          isOverdue
                            ? "bg-destructive/15 text-destructive"
                            : isDueSoon
                              ? "bg-amber-500/15 text-amber-800 dark:bg-neutral-800 dark:text-white"
                              : "bg-secondary text-muted-foreground",
                        )}
                      >
                        <Clock className="h-2.5 w-2.5" />
                        {isOverdue
                          ? `Overdue (${debt.due_date})`
                          : `Due ${debt.due_date}`}
                      </span>
                    )}
                    <span className="rounded-full bg-secondary/70 px-2 py-0.5">
                      {debt.direction === "lent"
                        ? debt.affect_cash_balance
                          ? "Cash adjusted"
                          : "Note only"
                        : "Reserved in safe spend"}
                    </span>
                  </div>

                  {/* Partial Repayment Progress */}
                  {settled > 0 && debt.status === "pending" && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                        <span>
                          Paid {formatCurrency(settled, currency)} ({paidPct}%)
                        </span>
                        <span>
                          {formatCurrency(remaining, currency)} remaining
                        </span>
                      </div>
                      <Progress value={paidPct} className="h-1.5" />
                    </div>
                  )}

                  {/* Repayment History Chips */}
                  {debt.settlements && debt.settlements.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {debt.settlements.map((s) => (
                        <span
                          key={s.id}
                          className="rounded-lg border border-border bg-secondary/35 px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                        >
                          {formatCurrency(s.amount, currency)} on {s.settled_on}
                          {s.note ? ` · ${s.note}` : ""}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Actions */}
                  {debt.status === "pending" ? (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5">
                      <Button
                        size="sm"
                        className="h-7 flex-1 gap-1 rounded-xl px-2.5 text-[11px] font-semibold"
                        onClick={() => void handleQuickFullSettle(debt)}
                      >
                        <Check className="h-3 w-3" />
                        Settle Full
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 rounded-xl px-2.5 text-[11px] font-medium"
                        onClick={() => openSettleSheet(debt, false)}
                      >
                        Partial
                      </Button>
                      {debt.direction === "lent" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 rounded-xl px-2.5 text-[11px] font-medium"
                          onClick={() => void handleCopyReminder(debt)}
                        >
                          <Copy className="h-3 w-3" />
                          Remind
                        </Button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDelete(debt.id)}
                        aria-label="Delete entry"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between border-t border-border pt-2 text-[10px] text-muted-foreground">
                      <span>
                        Settled on {debt.settled_on || debt.created_on}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDelete(debt.id)}
                        className="inline-flex items-center gap-1 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" />
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Lend / Borrow or Split Group Bill Bottom Sheet */}
      <Dialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={
          modalMode === "single"
            ? "Record Lend or Borrow"
            : "Split a Group Bill"
        }
        description={
          modalMode === "single"
            ? "Track money lent or owed with automatic balance & safe-spend protection."
            : "Logs only your share as spending and tracks what each friend owes you."
        }
      >
        <div className="space-y-3.5">
          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-secondary/45 p-1">
            <button
              type="button"
              onClick={() => setModalMode("single")}
              className={cn(
                "rounded-xl py-1.5 text-xs font-semibold transition-colors",
                modalMode === "single"
                  ? "bg-[#0E3B2E] text-white dark:bg-white dark:text-black"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              1-on-1 Lend / Borrow
            </button>
            <button
              type="button"
              onClick={() => setModalMode("split")}
              className={cn(
                "rounded-xl py-1.5 text-xs font-semibold transition-colors",
                modalMode === "split"
                  ? "bg-[#0E3B2E] text-white dark:bg-white dark:text-black"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Split Group Bill
            </button>
          </div>

          {modalMode === "single" ? (
            <form onSubmit={(e) => void handleCreateSingle(e)} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleDirectionSwitch("lent")}
                  className={cn(
                    "rounded-2xl border px-3 py-2 text-left transition-colors",
                    direction === "lent"
                      ? "border-[#0E3B2E] bg-[#E6EFE9] text-[#0E3B2E] dark:border-white dark:bg-white dark:text-black"
                      : "border-border bg-card text-muted-foreground",
                  )}
                >
                  <p className="text-xs font-bold">I Lent Money</p>
                  <p className="text-[10px] opacity-80">Friend owes me</p>
                </button>
                <button
                  type="button"
                  onClick={() => handleDirectionSwitch("borrowed")}
                  className={cn(
                    "rounded-2xl border px-3 py-2 text-left transition-colors",
                    direction === "borrowed"
                      ? "border-[#0E3B2E] bg-[#E6EFE9] text-[#0E3B2E] dark:border-white dark:bg-white dark:text-black"
                      : "border-border bg-card text-muted-foreground",
                  )}
                >
                  <p className="text-xs font-bold">I Owe / Borrowed</p>
                  <p className="text-[10px] opacity-80">I need to pay back</p>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-foreground">
                    Person Name
                  </label>
                  <Input
                    required
                    placeholder="e.g. Rahul"
                    value={personName}
                    onChange={(e) => setPersonName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-foreground">
                    Amount ({sym})
                  </label>
                  <Input
                    required
                    type="number"
                    min="1"
                    step="0.01"
                    placeholder="e.g. 1200"
                    value={amountStr}
                    onChange={(e) => setAmountStr(e.target.value)}
                  />
                </div>
              </div>

              {knownFriendNames.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {knownFriendNames.slice(0, 5).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setPersonName(n)}
                      className="rounded-full border border-border bg-secondary/50 px-2.5 py-0.5 text-[10px] font-medium text-foreground hover:bg-secondary"
                    >
                      {n}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-foreground">
                  Reason / Note (optional)
                </label>
                <Input
                  placeholder="e.g. Dinner share, cab fare, urgent UPI"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-foreground">
                    Date
                  </label>
                  <Input
                    type="date"
                    value={createdOn}
                    onChange={(e) => setCreatedOn(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-foreground">
                    Due Date (optional)
                  </label>
                  <Input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border bg-secondary/35 p-3">
                <input
                  type="checkbox"
                  checked={affectCash}
                  onChange={(e) => setAffectCash(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-[#0E3B2E]"
                />
                <div className="min-w-0 text-[11px] leading-relaxed">
                  <p className="font-semibold text-foreground">
                    {direction === "lent"
                      ? "Deduct from current cash balance until repaid"
                      : "Cash loan received into my bank / wallet"}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {direction === "lent"
                      ? "Reflects real cash leaving your bank without counting as a monthly expense."
                      : "Leave unchecked if a friend paid a bill for you. Either way, Balancio locks this amount before safe daily spend."}
                  </p>
                </div>
              </label>

              <Button
                type="submit"
                disabled={submitting}
                className="h-10 w-full rounded-xl text-xs font-semibold"
              >
                {submitting
                  ? "Saving..."
                  : direction === "lent"
                    ? "Save Lent Entry"
                    : "Save Borrowed Entry"}
              </Button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleCreateSplit(e)} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-foreground">
                    Bill Title
                  </label>
                  <Input
                    required
                    placeholder="e.g. Friday Dinner"
                    value={splitTitle}
                    onChange={(e) => setSplitTitle(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-foreground">
                    Total Paid ({sym})
                  </label>
                  <Input
                    required
                    type="number"
                    min="1"
                    step="0.01"
                    placeholder="e.g. 1600"
                    value={splitTotalStr}
                    onChange={(e) => setSplitTotalStr(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-foreground">
                    Your Share Category
                  </label>
                  <select
                    value={splitCategory}
                    onChange={(e) => setSplitCategory(e.target.value)}
                    className="flex h-10 w-full rounded-[12px] border border-input bg-background px-3 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    {(categories.length > 0
                      ? categories.map((c) => c.name)
                      : ["Food", "Travel", "Shopping", "Bills", "Other"]
                    ).map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-foreground">
                    Bill Date
                  </label>
                  <Input
                    type="date"
                    value={splitDate}
                    onChange={(e) => setSplitDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-foreground">
                  Friends in Split (comma-separated or tap Add)
                </label>
                <div className="flex gap-1.5">
                  <Input
                    placeholder="e.g. Rahul, Ameen, Zaid"
                    value={friendDraft}
                    onChange={(e) => setFriendDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addFriendFromDraft();
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-10 shrink-0 rounded-[12px] px-3 text-xs"
                    onClick={addFriendFromDraft}
                  >
                    + Add
                  </Button>
                </div>

                {friends.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {friends.map((f) => (
                      <span
                        key={f}
                        className="inline-flex items-center gap-1 rounded-full bg-[#E6EFE9] px-2.5 py-1 text-[11px] font-semibold text-[#0E3B2E] dark:bg-neutral-800 dark:text-white"
                      >
                        {f}
                        <button
                          type="button"
                          onClick={() => removeFriend(f)}
                          aria-label={`Remove ${f}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {knownFriendNames.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {knownFriendNames
                      .filter(
                        (n) =>
                          !friends.some(
                            (f) => f.toLowerCase() === n.toLowerCase(),
                          ),
                      )
                      .slice(0, 5)
                      .map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setFriends((prev) => [...prev, n])}
                          className="rounded-full border border-border bg-secondary/45 px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                        >
                          + {n}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 items-center gap-2.5">
                <label className="flex cursor-pointer items-center gap-2 rounded-2xl border border-border bg-secondary/35 px-3 py-2.5 text-[11px] font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={includeSelf}
                    onChange={(e) => setIncludeSelf(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#0E3B2E]"
                  />
                  <span>Include my share</span>
                </label>
                <div className="space-y-0.5">
                  <Input
                    type="date"
                    aria-label="Optional due date"
                    value={splitDueDate}
                    onChange={(e) => setSplitDueDate(e.target.value)}
                  />
                </div>
              </div>

              {/* Live Per-Person Split Preview */}
              {previewTotal > 0 && draftFriendsForPreview.length > 0 && (
                <div className="rounded-2xl border border-border bg-secondary/40 p-3 text-[11px]">
                  <div className="flex items-center justify-between font-semibold text-foreground">
                    <span>
                      Split across {previewPeopleCount} people
                    </span>
                    <span className="font-mono">
                      {formatCurrency(previewPerPerson, currency)} / person
                    </span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-2 text-[10px] text-muted-foreground">
                    <div>
                      Your {splitCategory} expense:{" "}
                      <strong className="font-mono text-foreground">
                        {formatCurrency(
                          includeSelf ? previewPerPerson : 0,
                          currency,
                        )}
                      </strong>
                    </div>
                    <div>
                      Friends owe you:{" "}
                      <strong className="font-mono text-foreground">
                        {formatCurrency(previewFriendsOweTotal, currency)}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              <Button
                type="submit"
                disabled={submitting}
                className="h-10 w-full rounded-xl text-xs font-semibold"
              >
                {submitting ? "Splitting Bill..." : "Save Split Bill"}
              </Button>
            </form>
          )}
        </div>
      </Dialog>

      {/* Partial / Full Settlement Bottom Sheet */}
      <Dialog
        open={Boolean(settleTarget)}
        onOpenChange={(open) => {
          if (!open) setSettleTarget(null);
        }}
        title={
          settleTarget
            ? `Settle with ${settleTarget.person_name}`
            : "Settle Balance"
        }
        description={
          settleTarget
            ? `Remaining: ${formatCurrency(settleTarget.remaining_amount, currency)}. Enter full or partial repayment.`
            : undefined
        }
      >
        {settleTarget && (
          <form onSubmit={(e) => void handleConfirmSettle(e)} className="space-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-foreground">
                  Amount Settled ({sym})
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setSettleAmountStr(settleTarget.remaining_amount)
                  }
                  className="text-[11px] font-semibold text-[#0E3B2E] underline dark:text-white"
                >
                  Full ({formatCurrency(settleTarget.remaining_amount, currency)})
                </button>
              </div>
              <Input
                required
                type="number"
                min="1"
                max={settleTarget.remaining_amount}
                step="0.01"
                placeholder={`Up to ${settleTarget.remaining_amount}`}
                value={settleAmountStr}
                onChange={(e) => setSettleAmountStr(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-foreground">
                Note (optional)
              </label>
              <Input
                placeholder="e.g. Received via GPay / PhonePe"
                value={settleNote}
                onChange={(e) => setSettleNote(e.target.value)}
              />
            </div>

            {settleTarget.direction === "borrowed" &&
              !settleTarget.affect_cash_balance && (
                <div className="space-y-2 rounded-2xl border border-border bg-secondary/35 p-3">
                  <label className="flex cursor-pointer items-start gap-2 text-[11px]">
                    <input
                      type="checkbox"
                      checked={logBorrowedAsExpense}
                      onChange={(e) =>
                        setLogBorrowedAsExpense(e.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 rounded accent-[#0E3B2E]"
                    />
                    <div>
                      <p className="font-semibold text-foreground">
                        Record my share as an expense now
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        Deducts this repayment from your balance and logs it in your spending category.
                      </p>
                    </div>
                  </label>
                  {logBorrowedAsExpense && (
                    <select
                      value={settleCategory}
                      onChange={(e) => setSettleCategory(e.target.value)}
                      className="flex h-9 w-full rounded-[10px] border border-input bg-background px-2.5 text-xs text-foreground"
                    >
                      {(categories.length > 0
                        ? categories.map((c) => c.name)
                        : ["Food", "Travel", "Shopping", "Bills", "Other"]
                      ).map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

            <Button
              type="submit"
              disabled={submitting}
              className="h-10 w-full rounded-xl text-xs font-semibold"
            >
              {submitting ? "Recording..." : "Confirm Settlement"}
            </Button>
          </form>
        )}
      </Dialog>
    </AppShell>
  );
}
