"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCheck,
  CheckCircle2,
  Info,
  ShieldAlert,
  X,
} from "lucide-react";
import { getBackupStatus } from "@/lib/api";
import type { DashboardData } from "@/lib/types";
import { cn, formatCurrency } from "@/lib/utils";

export interface AppNotificationItem {
  id: string;
  level: "critical" | "warning" | "positive" | "info";
  title: string;
  detail: string;
  tag: string;
  href?: string;
}

const SEEN_STORAGE_KEY = "balancio_notifications_seen_v1";

export function buildNotifications(
  dashboard: DashboardData | null,
): AppNotificationItem[] {
  if (!dashboard) return [];
  const items: AppNotificationItem[] = [];
  const snap = dashboard.snapshot;
  const currency = snap.currency_code || "INR";

  // 1. Overdue payday or deficit alerts
  if (snap.payday_overdue) {
    items.push({
      id: `payday-overdue-${snap.effective_payday}`,
      level: "warning",
      title: "Payday check-in due",
      detail: `Your scheduled payday (${snap.effective_payday}) has passed. Log your salary or update your next payday.`,
      tag: "Payday",
      href: "/income",
    });
  }

  // 2. Budget warning / exceeded alerts
  for (const b of snap.budget_statuses || []) {
    if (b.status === "exceeded") {
      items.push({
        id: `budget-exceeded-${b.budget_id}`,
        level: "critical",
        title: `${b.category_name} limit exceeded`,
        detail: `Spent ${formatCurrency(b.spent_amount, currency)} of ${formatCurrency(b.limit_amount, currency)} (${b.utilization_pct}%).`,
        tag: "Budget",
        href: "/budgets",
      });
    } else if (b.status === "warning") {
      items.push({
        id: `budget-warning-${b.budget_id}`,
        level: "warning",
        title: `${b.category_name} nearing limit (${b.utilization_pct}%)`,
        detail: `${formatCurrency(b.remaining_amount, currency)} remaining out of ${formatCurrency(b.limit_amount, currency)}.`,
        tag: "Budget",
        href: "/budgets",
      });
    }
  }

  // 3. Upcoming unpaid bills / commitments
  for (const c of (dashboard.upcoming_commitments || []).slice(0, 5)) {
    items.push({
      id: `bill-${c.id}-${c.next_due_date}`,
      level: "info",
      title: `Upcoming bill: ${c.title}`,
      detail: `${formatCurrency(c.amount, currency)} due on ${c.next_due_date} (reserved before safe spend).`,
      tag: "Bill",
      href: "/expenses",
    });
  }

  // 3.5. Pending Lend / Borrow ("Udhaar" & Split) due soon or overdue
  const todayIso = snap.as_of_date;
  for (const d of (dashboard.peer_debts || []).filter((x) => x.status === "pending")) {
    if (!d.due_date) continue;
    const due = d.due_date.slice(0, 10);
    const diffDays = Math.round(
      (Date.parse(due) - Date.parse(todayIso)) / 86_400_000,
    );
    if (diffDays <= 3) {
      const isOverdue = diffDays < 0;
      const amtStr = formatCurrency(d.remaining_amount, currency);
      items.push({
        id: `peer-debt-${d.id}-${due}`,
        level: isOverdue ? "warning" : "info",
        title:
          d.direction === "lent"
            ? `${d.person_name} owes you ${amtStr}${isOverdue ? " (overdue)" : ""}`
            : `Pay back ${d.person_name}: ${amtStr}${isOverdue ? " (overdue)" : ""}`,
        detail: `${d.reason ? `${d.reason} — ` : ""}${isOverdue ? `Was due on ${due}.` : diffDays === 0 ? "Due today." : `Due in ${diffDays} day(s) (${due}).`}`,
        tag: "Split",
        href: "/splits",
      });
    }
  }

  // 3.8. Credit Card utilization (>30%) & upcoming statement due-day alerts
  const todayDayNum = Number.parseInt(todayIso.slice(8, 10), 10) || 1;
  for (const ws of dashboard.wallet_summaries || []) {
    if (ws.wallet.kind !== "credit_card") continue;
    const dueAmt = Number.parseFloat(ws.current_balance) || 0;
    if (dueAmt <= 0) continue;
    const utilNum = ws.utilization_pct ? Number.parseFloat(ws.utilization_pct) : 0;
    if (utilNum >= 30) {
      items.push({
        id: `cc-util-${ws.wallet.id}-${snap.period_month}`,
        level: utilNum >= 70 ? "critical" : "warning",
        title: `${ws.wallet.name} at ${ws.utilization_pct}% credit utilization`,
        detail: `Unpaid card bill is ${formatCurrency(dueAmt, currency)}. Keeping card usage below 30% protects your credit score.`,
        tag: "Card",
        href: "/wallets",
      });
    } else if (ws.wallet.due_day) {
      const daysUntilDue =
        ws.wallet.due_day >= todayDayNum
          ? ws.wallet.due_day - todayDayNum
          : 30 - todayDayNum + ws.wallet.due_day;
      if (daysUntilDue <= 5) {
        items.push({
          id: `cc-due-${ws.wallet.id}-${snap.period_month}`,
          level: daysUntilDue <= 1 ? "warning" : "info",
          title: `${ws.wallet.name} bill due (${formatCurrency(dueAmt, currency)})`,
          detail:
            daysUntilDue === 0
              ? "Due today — pay from Bank in 1 tap so you avoid card interest."
              : `Due on the ${ws.wallet.due_day}th (in ~${daysUntilDue} day(s)).`,
          tag: "Card",
          href: "/wallets",
        });
      }
    }
  }

  // 4. Financial engine insights (savings rule, cashflow health, daily safe spend)
  for (let i = 0; i < (snap.insights || []).length; i += 1) {
    const ins = snap.insights[i];
    items.push({
      id: `insight-${i}-${ins.title}`,
      level: ins.level,
      title: ins.title,
      detail: ins.detail,
      tag: "Accountant",
      href: "/finances",
    });
  }

  // 5. Weekly on-phone backup reminder when real records exist
  if (dashboard.has_real_records) {
    const { daysSinceBackup } = getBackupStatus();
    if (daysSinceBackup === null || daysSinceBackup >= 7) {
      items.push({
        id: `backup-reminder-${snap.period_month}`,
        level: "info",
        title:
          daysSinceBackup === null
            ? "Save your first on-phone backup"
            : `Backup reminder (${daysSinceBackup} days since last export)`,
        detail:
          "Your ledger lives privately on your phone. Export a quick JSON backup to keep a safe copy.",
        tag: "Backup",
        href: "/settings",
      });
    }
  }

  return items;
}

export function useNotificationsState(dashboard: DashboardData | null) {
  const notifications = React.useMemo(
    () => buildNotifications(dashboard),
    [dashboard],
  );
  const [seenIds, setSeenIds] = React.useState<string[]>([]);

  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(SEEN_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setSeenIds(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const unreadCount = React.useMemo(
    () => notifications.filter((n) => !seenIds.includes(n.id)).length,
    [notifications, seenIds],
  );

  const markAllRead = React.useCallback(() => {
    const allIds = notifications.map((n) => n.id);
    setSeenIds(allIds);
    try {
      window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(allIds));
    } catch {
      // ignore storage errors
    }
  }, [notifications]);

  return {
    notifications,
    seenIds,
    unreadCount,
    markAllRead,
  };
}

function levelIcon(level: AppNotificationItem["level"], tag: string) {
  if (tag === "Bill" || tag === "Payday" || tag === "Split" || tag === "Card") {
    return CalendarClock;
  }
  if (level === "critical") return ShieldAlert;
  if (level === "warning") return AlertTriangle;
  if (level === "positive") return CheckCircle2;
  return Info;
}

export function NotificationsSheet({
  open,
  onClose,
  notifications,
  seenIds,
  unreadCount,
  onMarkAllRead,
}: {
  open: boolean;
  onClose: () => void;
  notifications: AppNotificationItem[];
  seenIds: string[];
  unreadCount: number;
  onMarkAllRead: () => void;
}) {
  if (!open) return null;

  return (
    <div className="absolute inset-0 z-50 flex items-start justify-center bg-black/45 p-3 pt-14 backdrop-blur-[2px]">
      <div
        className="absolute inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Notifications"
        className="relative z-10 flex max-h-[78dvh] w-full max-w-[376px] flex-col overflow-hidden rounded-3xl border border-border bg-card text-foreground shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-foreground">
              <Bell className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold tracking-tight text-foreground">
                  Notifications
                </p>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-[#0E3B2E] px-2 py-0.5 text-[10px] font-semibold text-white dark:bg-white dark:text-black">
                    {unreadCount} new
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Bills, budget alerts &amp; payday reminders
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Read all</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-foreground transition-colors hover:bg-secondary/80"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
          {notifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-10 text-center">
              <Bell className="mb-2 h-6 w-6 text-muted-foreground" />
              <p className="text-xs font-semibold text-foreground">
                You&apos;re all caught up
              </p>
              <p className="mt-1 max-w-[230px] text-[11px] text-muted-foreground">
                Upcoming bills, budget warnings, and payday reminders will show up here.
              </p>
            </div>
          ) : (
            notifications.map((item) => {
              const Icon = levelIcon(item.level, item.tag);
              const isUnread = !seenIds.includes(item.id);
              const body = (
                <div
                  className={cn(
                    "flex items-start gap-3 rounded-2xl border p-3 transition-colors",
                    isUnread
                      ? "border-border bg-secondary/55 hover:bg-secondary/80"
                      : "border-border/60 bg-card hover:bg-secondary/35",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl",
                      item.level === "critical"
                        ? "bg-red-100 text-red-700 dark:bg-neutral-800 dark:text-white"
                        : item.level === "warning"
                          ? "bg-amber-100 text-amber-800 dark:bg-neutral-800 dark:text-white"
                          : "bg-[#E6EFE9] text-[#0E3B2E] dark:bg-neutral-800 dark:text-white",
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full border border-border px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {item.tag}
                      </span>
                      {isUnread && (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-[#15803D] dark:bg-white" />
                      )}
                    </div>
                    <p className="mt-1 text-xs font-semibold leading-snug text-foreground">
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                      {item.detail}
                    </p>
                  </div>
                </div>
              );

              if (item.href) {
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={onClose}
                    className="block"
                  >
                    {body}
                  </Link>
                );
              }

              return <div key={item.id}>{body}</div>;
            })
          )}
        </div>
      </div>
    </div>
  );
}
