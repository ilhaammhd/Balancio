import type {
  AccountantInsight,
  Budget,
  BudgetStatusItem,
  CategorySpendItem,
  Commitment,
  FinancialSnapshot,
  InvestmentBucketRecommendation,
  PeerDebt,
  Profile,
  RecommendedCategoryLimit,
  SavingsContribution,
  SavingsGoal,
  SmartFinancialPlan,
  Transaction,
  WalletAccount,
  WalletSummaryItem,
  WalletTransfer,
} from "@/lib/types";

/** Convert numeric/string currency value to exact integer paise/cents. */
export function toCents(val: string | number | null | undefined): number {
  if (val === null || val === undefined || val === "") return 0;
  const num = typeof val === "number" ? val : Number.parseFloat(String(val));
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

/** Format integer paise/cents back to exact "0.00" decimal string. */
export function fromCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${whole}.${frac}`;
}

export function fmtMoney(cents: number, sym = "₹"): string {
  const val = Math.round(cents) / 100;
  return `${sym}${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

const MONTH_SHORT_NAMES = [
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
] as const;

/** Builds a YYYY-MM-DD string, clamping `day` into the valid range for that month. */
export function makeIsoDate(year: number, month1Based: number, day: number): string {
  const clamped = Math.min(Math.max(1, day), daysInMonth(year, month1Based));
  return `${String(year).padStart(4, "0")}-${String(month1Based).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
}

export function addDaysIso(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function diffDaysIso(targetIso: string, baseIso: string): number {
  const [y1, m1, d1] = targetIso.slice(0, 10).split("-").map(Number);
  const [y2, m2, d2] = baseIso.slice(0, 10).split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t1 - t2) / 86_400_000);
}

function formatDayShort(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTH_SHORT_NAMES[(m - 1) % 12]} ${y}`;
}

function formatDayMonth(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTH_SHORT_NAMES[(m - 1) % 12]}`;
}

function formatMonthLabel(year: number, month1Based: number): string {
  return `${MONTH_SHORT_NAMES[(month1Based - 1) % 12]} ${String(year).slice(-2)}`;
}

export function parsePeriodMonth(
  monthStr: string | undefined | null,
  fallbackIso: string,
): { monthStart: string; monthEnd: string; periodMonth: string; year: number; month: number } {
  if (monthStr && /^\d{4}-\d{2}/.test(monthStr)) {
    const [ys, ms] = monthStr.slice(0, 7).split("-");
    const y = Number.parseInt(ys, 10);
    const m = Number.parseInt(ms, 10);
    if (m >= 1 && m <= 12) {
      const last = daysInMonth(y, m);
      const pm = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
      return {
        monthStart: `${pm}-01`,
        monthEnd: `${pm}-${String(last).padStart(2, "0")}`,
        periodMonth: pm,
        year: y,
        month: m,
      };
    }
  }
  const [fy, fm] = fallbackIso.slice(0, 10).split("-").map(Number);
  const last = daysInMonth(fy, fm);
  const pm = `${String(fy).padStart(4, "0")}-${String(fm).padStart(2, "0")}`;
  return {
    monthStart: `${pm}-01`,
    monthEnd: `${pm}-${String(last).padStart(2, "0")}`,
    periodMonth: pm,
    year: fy,
    month: fm,
  };
}

export function resolveEffectivePayday(
  asOfIso: string,
  nextPayday: string | null,
  salaryDay: number | null,
): { effectivePayday: string; paydayOverdue: boolean } {
  if (nextPayday) {
    const clean = nextPayday.slice(0, 10);
    return { effectivePayday: clean, paydayOverdue: clean < asOfIso };
  }
  const [y, m] = asOfIso.slice(0, 10).split("-").map(Number);
  if (salaryDay !== null && salaryDay !== undefined) {
    const candidate = makeIsoDate(y, m, salaryDay);
    if (candidate >= asOfIso) {
      return { effectivePayday: candidate, paydayOverdue: false };
    }
    const ny = m === 12 ? y + 1 : y;
    const nm = m === 12 ? 1 : m + 1;
    return { effectivePayday: makeIsoDate(ny, nm, salaryDay), paydayOverdue: false };
  }
  return {
    effectivePayday: makeIsoDate(y, m, daysInMonth(y, m)),
    paydayOverdue: false,
  };
}

export function advanceCommitmentDueDate(
  currentDueIso: string,
  dueDay: number,
  frequency: string,
): string {
  const [y, m] = currentDueIso.slice(0, 10).split("-").map(Number);
  if (frequency === "weekly") {
    return addDaysIso(currentDueIso, 7);
  }
  if (frequency === "quarterly") {
    const total = m + 3;
    const ny = y + Math.floor((total - 1) / 12);
    const nm = ((total - 1) % 12) + 1;
    return makeIsoDate(ny, nm, dueDay);
  }
  if (frequency === "yearly") {
    return makeIsoDate(y + 1, m, dueDay);
  }
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return makeIsoDate(ny, nm, dueDay);
}

export function computeWalletSummaries(params: {
  profile: Profile;
  wallets: WalletAccount[];
  walletTransfers: WalletTransfer[];
  transactions: Transaction[];
  peerDebts?: PeerDebt[];
  asOfDate?: string;
  periodMonthStr?: string;
}): {
  summaries: WalletSummaryItem[];
  liquidCashCents: number;
  creditCardDueCents: number;
} {
  const {
    profile,
    wallets,
    walletTransfers,
    transactions,
    peerDebts = [],
  } = params;
  if (wallets.length === 0) {
    return { summaries: [], liquidCashCents: 0, creditCardDueCents: 0 };
  }
  const today = params.asOfDate || todayIsoDate();
  const { monthStart, monthEnd } = parsePeriodMonth(params.periodMonthStr, today);
  const cutoff = profile.starting_balance_as_of
    ? profile.starting_balance_as_of.slice(0, 10)
    : null;

  const defaultWallet =
    wallets.find((w) => w.is_default && w.kind !== "credit_card") ||
    wallets.find((w) => w.kind !== "credit_card") ||
    wallets[0];

  const stateMap = new Map<
    string,
    { wallet: WalletAccount; cents: number; monthIn: number; monthOut: number }
  >();
  for (const w of wallets) {
    stateMap.set(w.id, {
      wallet: w,
      cents: toCents(w.opening_balance),
      monthIn: 0,
      monthOut: 0,
    });
  }

  for (const tx of transactions) {
    const amt = toCents(tx.amount);
    if (amt <= 0) continue;
    const occ = tx.occurred_on.slice(0, 10);
    const targetId =
      tx.wallet_id && stateMap.has(tx.wallet_id)
        ? tx.wallet_id
        : defaultWallet.id;
    const st = stateMap.get(targetId);
    if (!st) continue;

    const isOutflow = tx.type === "expense" || tx.type === "deduction";
    if (occ >= monthStart && occ <= monthEnd) {
      if (tx.type === "income") st.monthIn += amt;
      else if (isOutflow) st.monthOut += amt;
    }

    if (!cutoff || occ >= cutoff) {
      if (st.wallet.kind === "credit_card") {
        // For credit cards, `cents` tracks unpaid card debt owed
        if (isOutflow) st.cents += amt;
        else if (tx.type === "income") st.cents -= amt;
      } else {
        if (tx.type === "income") st.cents += amt;
        else if (isOutflow) st.cents -= amt;
      }
    }
  }

  // Attribute cash-backed Lend & Borrow movements to default primary bank/cash wallet
  const defState = stateMap.get(defaultWallet.id);
  if (defState && defState.wallet.kind !== "credit_card") {
    for (const d of peerDebts) {
      if (!d.affect_cash_balance) continue;
      const principal = Math.max(0, toCents(d.principal_amount));
      const settled = Math.max(0, toCents(d.settled_amount));
      const createdDate = (d.created_on || today).slice(0, 10);
      const initialSign = d.direction === "lent" ? -1 : 1;
      if (!cutoff || createdDate >= cutoff) {
        defState.cents += initialSign * principal;
      }
      if (Array.isArray(d.settlements) && d.settlements.length > 0) {
        for (const s of d.settlements) {
          const sAmt = Math.max(0, toCents(s.amount));
          if (sAmt <= 0) continue;
          const sDate = (s.settled_on || createdDate).slice(0, 10);
          if (!cutoff || sDate >= cutoff) {
            defState.cents += -initialSign * sAmt;
          }
        }
      } else if (settled > 0) {
        const sDate = (d.settled_on || createdDate).slice(0, 10);
        if (!cutoff || sDate >= cutoff) {
          defState.cents += -initialSign * settled;
        }
      }
    }
  }

  // Apply internal wallet transfers & credit card bill payoffs
  for (const tr of walletTransfers) {
    const amt = Math.max(0, toCents(tr.amount));
    if (amt <= 0) continue;
    const tDate = tr.transferred_on.slice(0, 10);
    if (cutoff && tDate < cutoff) continue;

    const fromSt = stateMap.get(tr.from_wallet_id);
    const toSt = stateMap.get(tr.to_wallet_id);
    if (fromSt) {
      if (fromSt.wallet.kind === "credit_card") fromSt.cents += amt;
      else fromSt.cents -= amt;
    }
    if (toSt) {
      if (toSt.wallet.kind === "credit_card") toSt.cents -= amt;
      else toSt.cents += amt;
    }
  }

  let liquidCashCents = 0;
  let creditCardDueCents = 0;
  const summaries: WalletSummaryItem[] = [];

  for (const w of wallets) {
    const st = stateMap.get(w.id)!;
    if (w.kind === "credit_card") {
      creditCardDueCents += st.cents;
      const limitCents = w.credit_limit ? Math.max(0, toCents(w.credit_limit)) : 0;
      const duePos = Math.max(0, st.cents);
      const availCredit =
        limitCents > 0 ? fromCents(Math.max(0, limitCents - duePos)) : null;
      const utilPct =
        limitCents > 0
          ? Math.min(999, (duePos / limitCents) * 100).toFixed(1)
          : null;
      summaries.push({
        wallet: { ...w },
        current_balance: fromCents(st.cents),
        available_credit: availCredit,
        utilization_pct: utilPct,
        monthly_inflow: fromCents(st.monthIn),
        monthly_outflow: fromCents(st.monthOut),
      });
    } else {
      liquidCashCents += st.cents;
      summaries.push({
        wallet: { ...w },
        current_balance: fromCents(st.cents),
        available_credit: null,
        utilization_pct: null,
        monthly_inflow: fromCents(st.monthIn),
        monthly_outflow: fromCents(st.monthOut),
      });
    }
  }

  return { summaries, liquidCashCents, creditCardDueCents };
}

export function calculateFinancialSnapshot(params: {
  profile: Profile;
  transactions: Transaction[];
  commitments: Commitment[];
  budgets: Budget[];
  savingsGoals: SavingsGoal[];
  savingsContributions: SavingsContribution[];
  peerDebts?: PeerDebt[];
  wallets?: WalletAccount[];
  walletTransfers?: WalletTransfer[];
  /** Pass a rollup already computed by the caller to avoid recomputing it. */
  walletRollup?: ReturnType<typeof computeWalletSummaries>;
  asOfDate?: string;
  periodMonthStr?: string;
}): FinancialSnapshot {
  const today = params.asOfDate || todayIsoDate();
  const { monthStart, monthEnd, periodMonth, year, month } = parsePeriodMonth(
    params.periodMonthStr,
    today,
  );
  const {
    profile,
    transactions,
    commitments,
    budgets,
    savingsGoals,
    savingsContributions,
    peerDebts = [],
    wallets = [],
    walletTransfers = [],
  } = params;

  const startingBalance = toCents(profile.starting_balance);
  const cutoff = profile.starting_balance_as_of
    ? profile.starting_balance_as_of.slice(0, 10)
    : null;

  let totalInflows = 0;
  let totalOutflows = 0;
  let totalAllOutflows = 0;
  const activeOutflowMonths = new Set<string>();
  let monthlyIncome = 0;
  let monthlyExpenses = 0;
  let monthlyDeductions = 0;
  let todaySpending = 0;
  let weeklyExpenses = 0;
  const weekStart = addDaysIso(today, -6);

  const categoryTotals = new Map<string, number>();
  const monthlyIncomeMap = new Map<string, number>();
  const monthlyOutflowMap = new Map<string, number>();

  for (const tx of transactions) {
    const amt = toCents(tx.amount);
    if (amt <= 0) continue;
    const occ = tx.occurred_on.slice(0, 10);
    const mk = occ.slice(0, 7);
    const isOutflow = tx.type === "expense" || tx.type === "deduction";

    if (tx.type === "income") {
      monthlyIncomeMap.set(mk, (monthlyIncomeMap.get(mk) || 0) + amt);
    } else if (isOutflow) {
      totalAllOutflows += amt;
      activeOutflowMonths.add(mk);
      monthlyOutflowMap.set(mk, (monthlyOutflowMap.get(mk) || 0) + amt);
    }

    if (!cutoff || occ >= cutoff) {
      if (tx.type === "income") totalInflows += amt;
      else if (isOutflow) totalOutflows += amt;
    }

    if (occ >= monthStart && occ <= monthEnd) {
      if (tx.type === "income") {
        monthlyIncome += amt;
      } else if (isOutflow) {
        monthlyExpenses += amt;
        if (tx.type === "deduction") monthlyDeductions += amt;
        const catKey = (tx.category_name || "").trim() || "Other";
        categoryTotals.set(catKey, (categoryTotals.get(catKey) || 0) + amt);
      }
    }

    if (isOutflow && occ === today) {
      todaySpending += amt;
    }
    if (isOutflow && occ >= weekStart && occ <= today) {
      weeklyExpenses += amt;
    }
  }

  let peerCashDelta = 0;
  let peerLentTotal = 0;
  let peerBorrowedTotal = 0;
  const peerSparklineEvents: { date: string; delta: number }[] = [];

  for (const d of peerDebts) {
    const principal = Math.max(0, toCents(d.principal_amount));
    const settled = Math.max(0, toCents(d.settled_amount));
    const remaining =
      d.status === "settled"
        ? 0
        : Math.max(0, toCents(d.remaining_amount || fromCents(Math.max(0, principal - settled))));

    if (d.status === "pending" && remaining > 0) {
      if (d.direction === "lent") peerLentTotal += remaining;
      else peerBorrowedTotal += remaining;
    }

    if (d.affect_cash_balance) {
      const createdDate = (d.created_on || today).slice(0, 10);
      const initialSign = d.direction === "lent" ? -1 : 1;
      if (!cutoff || createdDate >= cutoff) {
        const delta = initialSign * principal;
        peerCashDelta += delta;
        peerSparklineEvents.push({ date: createdDate, delta });
      }
      if (Array.isArray(d.settlements) && d.settlements.length > 0) {
        for (const s of d.settlements) {
          const sAmt = Math.max(0, toCents(s.amount));
          if (sAmt <= 0) continue;
          const sDate = (s.settled_on || createdDate).slice(0, 10);
          if (!cutoff || sDate >= cutoff) {
            const delta = -initialSign * sAmt;
            peerCashDelta += delta;
            peerSparklineEvents.push({ date: sDate, delta });
          }
        }
      } else if (settled > 0) {
        const sDate = (d.settled_on || createdDate).slice(0, 10);
        if (!cutoff || sDate >= cutoff) {
          const delta = -initialSign * settled;
          peerCashDelta += delta;
          peerSparklineEvents.push({ date: sDate, delta });
        }
      }
    }
  }

  const recordedBalance = startingBalance + totalInflows - totalOutflows + peerCashDelta;
  const activeSpendingMonths = activeOutflowMonths.size;
  const averageMonthlySpending =
    activeSpendingMonths > 0
      ? Math.round(totalAllOutflows / activeSpendingMonths)
      : 0;
  const monthlyNetSavings = monthlyIncome - monthlyExpenses;

  const { effectivePayday, paydayOverdue } = resolveEffectivePayday(
    today,
    profile.next_payday,
    profile.salary_day,
  );
  const daysUntilPayday = Math.max(1, diffDaysIso(effectivePayday, today));

  const reservationHorizon = effectivePayday > today ? effectivePayday : today;
  let reservedCommitments = 0;
  for (const c of commitments) {
    if (
      c.status === "upcoming" &&
      c.reserve_in_safe_spend &&
      c.next_due_date.slice(0, 10) <= reservationHorizon
    ) {
      reservedCommitments += Math.max(0, toCents(c.amount));
    }
  }
  for (const d of peerDebts) {
    if (d.status !== "pending" || d.direction !== "borrowed") continue;
    const rem = Math.max(0, toCents(d.remaining_amount));
    if (rem <= 0) continue;
    if (d.affect_cash_balance || !d.due_date || d.due_date.slice(0, 10) <= reservationHorizon) {
      reservedCommitments += rem;
    }
  }

  const protectedGoalIds = new Set(
    savingsGoals
      .filter((g) => g.is_protected && (g.status === "active" || g.status === "completed"))
      .map((g) => g.id),
  );
  let protectedSavingsReserved = 0;
  let monthlySavingsContributed = 0;
  for (const sc of savingsContributions) {
    const amt = Math.max(0, toCents(sc.amount));
    const cDate = sc.contributed_on.slice(0, 10);
    if (cDate >= monthStart && cDate <= monthEnd) {
      monthlySavingsContributed += amt;
    }
    if (
      sc.allocation_type === "reserve" &&
      protectedGoalIds.has(sc.goal_id) &&
      (!cutoff || cDate >= cutoff)
    ) {
      protectedSavingsReserved += amt;
    }
  }

  let totalSavingsAccumulated = 0;
  let savingsTargetTotal = 0;
  for (const g of savingsGoals) {
    if (g.status !== "paused") {
      totalSavingsAccumulated += Math.max(0, toCents(g.current_amount));
      savingsTargetTotal += Math.max(0, toCents(g.target_amount));
    }
  }

  const discretionaryRemaining =
    recordedBalance - reservedCommitments - protectedSavingsReserved;
  const isDeficit = discretionaryRemaining < 0;
  const dailySafeToSpend =
    discretionaryRemaining > 0
      ? Math.round(discretionaryRemaining / daysUntilPayday)
      : 0;

  const todayPeriod = today.slice(0, 7);
  const monthDays = daysInMonth(year, month);
  let daysElapsed: number;
  if (periodMonth < todayPeriod) {
    // Past month: the full month has elapsed
    daysElapsed = monthDays;
  } else if (periodMonth > todayPeriod) {
    // Future month: nothing elapsed yet; avoid divide-by-zero
    daysElapsed = 1;
  } else {
    const todayDayNum = Number.parseInt(today.slice(8, 10), 10) || 1;
    daysElapsed = Math.max(1, Math.min(todayDayNum, monthDays));
  }
  const avgDailyBurn =
    monthlyExpenses > 0 ? Math.round(monthlyExpenses / daysElapsed) : 0;
  const willLastUntilPayday =
    !isDeficit && (avgDailyBurn === 0 || dailySafeToSpend >= Math.round(avgDailyBurn * 0.5));

  const categoryBreakdown: CategorySpendItem[] = [];
  if (monthlyExpenses > 0) {
    const sorted = Array.from(categoryTotals.entries()).sort((a, b) => b[1] - a[1]);
    for (const [catName, catAmt] of sorted) {
      const sharePct = ((catAmt / monthlyExpenses) * 100).toFixed(2);
      categoryBreakdown.push({
        category_name: catName,
        amount: fromCents(catAmt),
        share_pct: sharePct,
      });
    }
  }

  const budgetStatuses: BudgetStatusItem[] = [];
  let monthlyBudgetLimitTotal = 0;
  let monthlyBudgetSpentTotal = 0;

  // Pre-build a case-insensitive category -> spent map (merges e.g. "food" + "Food")
  const categoryTotalsLower = new Map<string, number>();
  for (const [ck, cv] of categoryTotals) {
    const lk = ck.toLowerCase();
    categoryTotalsLower.set(lk, (categoryTotalsLower.get(lk) || 0) + cv);
  }

  for (const b of budgets) {
    if (b.period_month.slice(0, 7) !== periodMonth) continue;
    const limitAmt = Math.max(0, toCents(b.limit_amount));
    const spentAmt = categoryTotalsLower.get(b.category_name.trim().toLowerCase()) || 0;
    const remainingAmt = limitAmt - spentAmt;
    const utilNum =
      limitAmt > 0 ? (spentAmt / limitAmt) * 100 : spentAmt > 0 ? 100 : 0;
    const thresholdNum = b.alert_threshold_pct
      ? Number.parseFloat(b.alert_threshold_pct)
      : 80;
    let status: "ok" | "warning" | "exceeded" = "ok";
    if (spentAmt > limitAmt && (limitAmt > 0 || spentAmt > 0)) {
      status = "exceeded";
    } else if (utilNum >= thresholdNum && spentAmt > 0) {
      status = "warning";
    }

    monthlyBudgetLimitTotal += limitAmt;
    monthlyBudgetSpentTotal += spentAmt;
    budgetStatuses.push({
      budget_id: b.id,
      category_name: b.category_name,
      limit_amount: fromCents(limitAmt),
      spent_amount: fromCents(spentAmt),
      remaining_amount: fromCents(remainingAmt),
      utilization_pct: utilNum.toFixed(2),
      alert_threshold_pct: thresholdNum.toFixed(2),
      status,
    });
  }

  let savingsRatePct = "0.00";
  if (monthlyIncome > 0) {
    const netSaved = Math.max(0, monthlyIncome - monthlyExpenses);
    const basis = Math.max(monthlySavingsContributed, netSaved);
    savingsRatePct = Math.min(100, (basis / monthlyIncome) * 100).toFixed(2);
  }

  // 14-day sparkline
  const runningStart = addDaysIso(today, -13);
  let baseBeforeWindow = startingBalance;
  const dailyDeltas = new Map<string, number>();
  for (const tx of transactions) {
    const occ = tx.occurred_on.slice(0, 10);
    if (cutoff && occ < cutoff) continue;
    const signed = tx.type === "income" ? toCents(tx.amount) : -toCents(tx.amount);
    if (occ < runningStart) {
      baseBeforeWindow += signed;
    } else if (occ <= today) {
      dailyDeltas.set(occ, (dailyDeltas.get(occ) || 0) + signed);
    }
  }
  for (const ev of peerSparklineEvents) {
    if (ev.date < runningStart) {
      baseBeforeWindow += ev.delta;
    } else if (ev.date <= today) {
      dailyDeltas.set(ev.date, (dailyDeltas.get(ev.date) || 0) + ev.delta);
    }
  }
  const balanceSparkline: { date: string; balance: number }[] = [];
  let running = baseBeforeWindow;
  for (let offset = 0; offset < 14; offset += 1) {
    const day = addDaysIso(runningStart, offset);
    running += dailyDeltas.get(day) || 0;
    balanceSparkline.push({
      date: formatDayMonth(day),
      balance: Number((running / 100).toFixed(2)),
    });
  }

  // 6-month cashflow series
  const monthlyCashflowSeries: { month: string; income: number; expenses: number }[] = [];
  for (let offset = -5; offset <= 0; offset += 1) {
    const totalM = year * 12 + (month - 1) + offset;
    const yr = Math.floor(totalM / 12);
    const mo = (totalM % 12) + 1;
    const mk = `${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}`;
    monthlyCashflowSeries.push({
      month: formatMonthLabel(yr, mo),
      income: Number(((monthlyIncomeMap.get(mk) || 0) / 100).toFixed(2)),
      expenses: Number(((monthlyOutflowMap.get(mk) || 0) / 100).toFixed(2)),
    });
  }

  const sym = profile.currency_symbol || "₹";
  const insights: AccountantInsight[] = [];
  if (isDeficit) {
    insights.push({
      level: "critical",
      title: "Commitments & reserves exceed available balance",
      detail: `After reserving ${fmtMoney(reservedCommitments, sym)} for upcoming bills and ${fmtMoney(protectedSavingsReserved, sym)} for protected savings, discretionary funds are ${fmtMoney(discretionaryRemaining, sym)}. Pause optional spending until payday.`,
    });
  } else if (paydayOverdue) {
    insights.push({
      level: "warning",
      title: "Payday date has passed",
      detail: `Your configured payday (${effectivePayday}) has passed. Record your salary or update your next payday in Settings for an accurate daily allowance.`,
    });
  } else if (recordedBalance > 0 || monthlyIncome > 0) {
    insights.push({
      level: "positive",
      title: `Safe daily allowance: ${fmtMoney(dailySafeToSpend, sym)}/day`,
      detail: `You have ${fmtMoney(discretionaryRemaining, sym)} in discretionary funds across ${daysUntilPayday} day(s) until ${formatDayShort(effectivePayday)}.`,
    });
  }

  const exceeded = budgetStatuses.filter((b) => b.status === "exceeded");
  const warning = budgetStatuses.filter((b) => b.status === "warning");
  if (exceeded.length > 0) {
    insights.push({
      level: "critical",
      title: `Budget exceeded in ${exceeded.length} ${exceeded.length === 1 ? "category" : "categories"}`,
      detail: `${exceeded.slice(0, 3).map((b) => b.category_name).join(", ")} exceeded monthly spending limits. Trim discretionary spend here first.`,
    });
  } else if (warning.length > 0) {
    insights.push({
      level: "warning",
      title: "Approaching monthly budget limit",
      detail: `${warning.slice(0, 3).map((b) => b.category_name).join(", ")} reached your alert threshold. Keep remaining spending disciplined.`,
    });
  }

  const savingsTargetCents = toCents(profile.monthly_savings_target);
  if (savingsTargetCents > 0) {
    if (monthlySavingsContributed >= savingsTargetCents) {
      insights.push({
        level: "positive",
        title: "Monthly savings target met",
        detail: `You contributed ${fmtMoney(monthlySavingsContributed, sym)} against your ${fmtMoney(savingsTargetCents, sym)} monthly target.`,
      });
    } else {
      const gap = savingsTargetCents - monthlySavingsContributed;
      insights.push({
        level: "info",
        title: `${fmtMoney(gap, sym)} left for this month's savings goal`,
        detail: `Contributed ${fmtMoney(monthlySavingsContributed, sym)} of ${fmtMoney(savingsTargetCents, sym)} planned this month.`,
      });
    }
  } else if (monthlyIncome > 0) {
    const tenPctTarget = Math.round(monthlyIncome * 0.1);
    const actualSaved = Math.max(
      monthlySavingsContributed,
      Math.max(0, monthlyNetSavings),
    );
    if (actualSaved >= tenPctTarget) {
      insights.push({
        level: "positive",
        title: `On track for 10% monthly savings (${fmtMoney(tenPctTarget, sym)})`,
        detail: `Net monthly savings (${fmtMoney(actualSaved, sym)}, ${savingsRatePct}%) meets the 10% monthly benchmark.`,
      });
    } else {
      const gap = tenPctTarget - actualSaved;
      insights.push({
        level: "warning",
        title: `Below 10% monthly savings target by ${fmtMoney(gap, sym)}`,
        detail: `Aim to keep at least 10% (${fmtMoney(tenPctTarget, sym)}/mo) of your ${fmtMoney(monthlyIncome, sym)} monthly income saved.`,
      });
    }
  }

  const walletRollup =
    params.walletRollup ??
    (wallets.length > 0
      ? computeWalletSummaries({
          profile,
          wallets,
          walletTransfers,
          transactions,
          peerDebts,
          asOfDate: today,
          periodMonthStr: params.periodMonthStr,
        })
      : null);

  return {
    as_of_date: today,
    period_month: periodMonth,
    currency_code: profile.currency_code || "INR",
    currency_symbol: sym,
    starting_balance: fromCents(startingBalance),
    recorded_balance: fromCents(recordedBalance),
    available_balance: fromCents(recordedBalance),
    monthly_income: fromCents(monthlyIncome),
    total_expenses: fromCents(monthlyExpenses),
    monthly_deductions: fromCents(monthlyDeductions),
    today_spending: fromCents(todaySpending),
    average_monthly_spending: fromCents(averageMonthlySpending),
    active_spending_months: activeSpendingMonths,
    monthly_net_savings: fromCents(monthlyNetSavings),
    weekly_expenses: fromCents(weeklyExpenses),
    reserved_commitments: fromCents(reservedCommitments),
    protected_savings_reserved: fromCents(protectedSavingsReserved),
    total_savings_accumulated: fromCents(totalSavingsAccumulated),
    savings_target_total: fromCents(savingsTargetTotal),
    monthly_savings_contributed: fromCents(monthlySavingsContributed),
    discretionary_remaining: fromCents(discretionaryRemaining),
    effective_payday: effectivePayday,
    days_until_payday: daysUntilPayday,
    payday_overdue: paydayOverdue,
    daily_safe_to_spend: fromCents(dailySafeToSpend),
    is_deficit: isDeficit,
    will_last_until_payday: willLastUntilPayday,
    savings_rate_pct: savingsRatePct,
    monthly_budget_limit_total: fromCents(monthlyBudgetLimitTotal),
    monthly_budget_spent_total: fromCents(monthlyBudgetSpentTotal),
    category_breakdown: categoryBreakdown,
    budget_statuses: budgetStatuses,
    insights,
    balance_sparkline: balanceSparkline,
    monthly_cashflow_series: monthlyCashflowSeries,
    peer_lent_total: fromCents(peerLentTotal),
    peer_borrowed_total: fromCents(peerBorrowedTotal),
    liquid_cash_balance: fromCents(
      walletRollup ? walletRollup.liquidCashCents : recordedBalance,
    ),
    credit_card_due_total: fromCents(
      walletRollup ? Math.max(0, walletRollup.creditCardDueCents) : 0,
    ),
  };
}

export function evaluateAffordability(
  snapshot: FinancialSnapshot,
  purchaseAmountNum: number,
): Record<string, unknown> {
  const amt = Math.max(0, toCents(purchaseAmountNum));
  const discBefore = toCents(snapshot.discretionary_remaining);
  const dailyBefore = toCents(snapshot.daily_safe_to_spend);
  const after = discBefore - amt;
  const days = Math.max(1, snapshot.days_until_payday);
  const newDaily = after > 0 ? Math.round(after / days) : 0;
  const sym = snapshot.currency_symbol || "₹";
  const affordable = after >= 0;

  let verdict: string;
  if (!affordable) {
    verdict = `Not recommended right now. A ${fmtMoney(amt, sym)} purchase leaves a ${fmtMoney(Math.abs(after), sym)} shortfall against your reserved commitments (${fmtMoney(toCents(snapshot.reserved_commitments), sym)}) and protected savings (${fmtMoney(toCents(snapshot.protected_savings_reserved), sym)}).`;
  } else if (newDaily < Math.round(dailyBefore * 0.5) && dailyBefore > 0) {
    verdict = `Technically affordable, but tight. After ${fmtMoney(amt, sym)}, your discretionary buffer drops from ${fmtMoney(discBefore, sym)} to ${fmtMoney(after, sym)}, reducing your daily safe spend to ${fmtMoney(newDaily, sym)}/day for the next ${days} day(s).`;
  } else {
    verdict = `Yes, affordable within your discretionary funds. Remaining discretionary money becomes ${fmtMoney(after, sym)} (${fmtMoney(newDaily, sym)}/day across ${days} day(s) until payday).`;
  }

  return {
    purchase_amount: fromCents(amt),
    affordable,
    discretionary_before: fromCents(discBefore),
    discretionary_after: fromCents(after),
    daily_safe_spend_before: fromCents(dailyBefore),
    daily_safe_spend_after: fromCents(newDaily),
    days_until_payday: days,
    verdict,
  };
}

const ESSENTIAL_KEYWORDS = [
  "rent",
  "bill",
  "commitment",
  "grocer",
  "health",
  "medic",
  "transport",
  "travel",
  "commute",
  "fuel",
  "loan",
  "emi",
  "tax",
  "utility",
  "electric",
];

function classifyTier(categoryName: string): "essential" | "discretionary" {
  const lower = categoryName.trim().toLowerCase();
  return ESSENTIAL_KEYWORDS.some((k) => lower.includes(k))
    ? "essential"
    : "discretionary";
}

function roundCleanLimitCents(cents: number): number {
  const amt = Math.max(0, Math.round(cents));
  if (amt >= 50_000) {
    // >= 500.00 -> round to nearest 50.00 (5000 paise)
    return Math.round(amt / 5_000) * 5_000;
  }
  return amt;
}

function monthlyCommitmentEquivalentCents(c: Commitment): number {
  const amt = Math.max(0, toCents(c.amount));
  if (c.status === "paused") return 0;
  if (c.frequency === "weekly") return Math.round(amt * 4.33);
  if (c.frequency === "quarterly") return Math.round(amt / 3);
  if (c.frequency === "yearly") return Math.round(amt / 12);
  if (c.frequency === "one_time") return c.status === "upcoming" ? amt : 0;
  return amt;
}

export function generateSpendingAndInvestmentPlan(params: {
  profile: Profile;
  snapshot: FinancialSnapshot;
  transactions: Transaction[];
  commitments: Commitment[];
  budgets: Budget[];
}): SmartFinancialPlan {
  const { profile, snapshot, transactions, commitments, budgets } = params;
  const sym = snapshot.currency_symbol || "₹";
  const { monthStart, monthEnd, periodMonth } = parsePeriodMonth(
    snapshot.period_month,
    snapshot.as_of_date,
  );

  const incomeMonths = new Map<string, number>();
  const outflowMonths = new Set<string>();
  const histCatTotals = new Map<string, number>();
  const curCatTotals = new Map<string, number>();

  for (const tx of transactions) {
    const amt = toCents(tx.amount);
    if (amt <= 0) continue;
    const occ = tx.occurred_on.slice(0, 10);
    const mk = occ.slice(0, 7);
    if (tx.type === "income") {
      incomeMonths.set(mk, (incomeMonths.get(mk) || 0) + amt);
    } else if (tx.type === "expense" || tx.type === "deduction") {
      outflowMonths.add(mk);
      const cname = (tx.category_name || "").trim() || "Other";
      histCatTotals.set(cname, (histCatTotals.get(cname) || 0) + amt);
      if (occ >= monthStart && occ <= monthEnd) {
        curCatTotals.set(cname, (curCatTotals.get(cname) || 0) + amt);
      }
    }
  }

  const avgHistIncome =
    incomeMonths.size > 0
      ? Math.round(
          Array.from(incomeMonths.values()).reduce((a, b) => a + b, 0) /
            incomeMonths.size,
        )
      : 0;
  const numOutflowMonths = Math.max(1, outflowMonths.size);

  const snapMonthlyIncome = toCents(snapshot.monthly_income);
  const expectedSalary = toCents(profile.monthly_income_expected);
  const availBal = toCents(snapshot.available_balance);

  let incomeBasis = 0;
  let incomeSource = "no_income_recorded_yet";
  if (snapMonthlyIncome > 0) {
    incomeBasis = snapMonthlyIncome;
    incomeSource = "recorded_monthly_income";
  } else if (expectedSalary > 0) {
    incomeBasis = expectedSalary;
    incomeSource = "expected_monthly_salary";
  } else if (avgHistIncome > 0) {
    incomeBasis = avgHistIncome;
    incomeSource = "historical_average_income";
  } else if (availBal > 0) {
    incomeBasis = availBal;
    incomeSource = "available_balance_pool";
  }

  const fixedByCat = new Map<string, number>();
  let fixedCommitmentsMonthly = 0;
  for (const c of commitments) {
    const eq = monthlyCommitmentEquivalentCents(c);
    if (eq > 0) {
      const cname = (c.category_name || "").trim() || "Bills & Commitments";
      fixedByCat.set(cname, (fixedByCat.get(cname) || 0) + eq);
      fixedCommitmentsMonthly += eq;
    }
  }

  let needsRecommended = 0;
  let wantsRecommended = 0;
  let investRecommended = 0;
  let needsPct = "0.00";
  let wantsPct = "0.00";
  let investPct = "0.00";

  if (incomeBasis > 0) {
    const explicitSavingsTarget = toCents(profile.monthly_savings_target);
    const baseInvest =
      explicitSavingsTarget > 0
        ? explicitSavingsTarget
        : Math.round(incomeBasis * 0.1);
    const minNeedsFloor = Math.max(
      fixedCommitmentsMonthly,
      Math.round(incomeBasis * 0.6),
    );
    if (minNeedsFloor >= incomeBasis) {
      needsRecommended = incomeBasis;
    } else {
      needsRecommended = Math.min(minNeedsFloor, Math.round(incomeBasis * 0.75));
      if (fixedCommitmentsMonthly > needsRecommended) {
        needsRecommended = Math.min(incomeBasis, fixedCommitmentsMonthly);
      }
      const remAfterNeeds = Math.max(0, incomeBasis - needsRecommended);
      investRecommended = Math.min(baseInvest, Math.round(remAfterNeeds * 0.65));
      if (
        remAfterNeeds >= baseInvest &&
        remAfterNeeds - baseInvest >= Math.round(incomeBasis * 0.1)
      ) {
        investRecommended = baseInvest;
      }
      wantsRecommended = Math.max(
        0,
        incomeBasis - needsRecommended - investRecommended,
      );
    }
    needsPct = ((needsRecommended / incomeBasis) * 100).toFixed(2);
    wantsPct = ((wantsRecommended / incomeBasis) * 100).toFixed(2);
    investPct = ((investRecommended / incomeBasis) * 100).toFixed(2);
  } else {
    needsRecommended = fixedCommitmentsMonthly;
  }

  const spendablePool = needsRecommended + wantsRecommended;
  const recommendedDailyDiscretionary =
    wantsRecommended > 0 ? Math.round(wantsRecommended / 30) : 0;

  const existingBudgetMap = new Map<string, number>();
  for (const b of budgets) {
    if (b.period_month.slice(0, 7) === periodMonth) {
      existingBudgetMap.set(b.category_name.trim().toLowerCase(), toCents(b.limit_amount));
    }
  }

  const candidateCats: string[] = [];
  const candidateLower = new Set<string>();
  for (const cname of [
    ...fixedByCat.keys(),
    ...histCatTotals.keys(),
    ...curCatTotals.keys(),
  ]) {
    const lk = cname.toLowerCase();
    if (!candidateLower.has(lk)) {
      candidateLower.add(lk);
      candidateCats.push(cname);
    }
  }

  const defaultBenchmarks: [string, number][] = [
    ["Bills", 0.25],
    ["Food", 0.15],
    ["Travel", 0.08],
    ["Shopping", 0.1],
    ["Healthcare", 0.05],
    ["Subscriptions", 0.04],
  ];
  if (incomeBasis > 0 && candidateCats.length < 4) {
    for (const [defCat] of defaultBenchmarks) {
      if (
        !candidateCats.some(
          (x) =>
            defCat.toLowerCase().includes(x.toLowerCase()) ||
            x.toLowerCase().includes(defCat.toLowerCase()),
        )
      ) {
        candidateCats.push(defCat);
      }
      if (candidateCats.length >= 5) break;
    }
  }
  const benchmarkWeights = new Map(
    defaultBenchmarks.map(([k, w]) => [k.toLowerCase(), w]),
  );

  const rawRecs: {
    cname: string;
    tier: "essential" | "discretionary";
    curSpent: number;
    histAvg: number;
    targetAmt: number;
  }[] = [];

  for (const cname of candidateCats) {
    const tier = classifyTier(cname);
    const curSpent = curCatTotals.get(cname) || 0;
    const histAvg = histCatTotals.has(cname)
      ? Math.round((histCatTotals.get(cname) || 0) / numOutflowMonths)
      : 0;
    const fixedFloor = fixedByCat.get(cname) || 0;

    let targetAmt = 0;
    if (incomeBasis > 0) {
      const benchW =
        benchmarkWeights.get(cname.toLowerCase()) ??
        (tier === "essential" ? 0.14 : 0.08);
      const benchmarkAmt = Math.round(incomeBasis * benchW);
      if (histAvg > 0) {
        if (tier === "discretionary" && histAvg > benchmarkAmt) {
          targetAmt = Math.max(benchmarkAmt, Math.round(histAvg * 0.85));
        } else if (tier === "essential") {
          targetAmt = Math.max(fixedFloor, histAvg);
        } else {
          targetAmt = Math.max(histAvg, Math.round(benchmarkAmt * 0.75));
        }
      } else {
        targetAmt = Math.max(fixedFloor, benchmarkAmt);
      }
    } else {
      const basisAvg = Math.max(curSpent, histAvg, fixedFloor);
      targetAmt =
        tier === "discretionary" && basisAvg > 0
          ? Math.round(basisAvg * 0.85)
          : basisAvg;
    }
    rawRecs.push({
      cname,
      tier,
      curSpent,
      histAvg,
      targetAmt: Math.max(fixedFloor, targetAmt),
    });
  }

  let scale = 1;
  if (spendablePool > 0 && rawRecs.length > 0) {
    const fixedSum = rawRecs.reduce(
      (acc, r) => acc + (fixedByCat.get(r.cname) || 0),
      0,
    );
    const variableSum = rawRecs.reduce(
      (acc, r) => acc + Math.max(0, r.targetAmt - (fixedByCat.get(r.cname) || 0)),
      0,
    );
    const availForVar = Math.max(0, spendablePool - fixedSum);
    if (variableSum > availForVar && variableSum > 0) {
      scale = availForVar / variableSum;
    }
  }

  const totalExpensesCents = toCents(snapshot.total_expenses);
  const categoryRecommendations: RecommendedCategoryLimit[] = [];
  for (const r of rawRecs) {
    const fixedFloor = fixedByCat.get(r.cname) || 0;
    const scaledVar = Math.round(Math.max(0, r.targetAmt - fixedFloor) * scale);
    const recLimit = Math.max(fixedFloor, roundCleanLimitCents(fixedFloor + scaledVar));
    if (recLimit <= 0) continue;

    const existingLim = existingBudgetMap.get(r.cname.toLowerCase());
    const sharePct =
      incomeBasis > 0
        ? ((recLimit / incomeBasis) * 100).toFixed(2)
        : totalExpensesCents > 0
          ? ((recLimit / totalExpensesCents) * 100).toFixed(2)
          : "0.00";

    const refSpend = Math.max(r.curSpent, r.histAvg);
    let action: "trim" | "maintain" | "set_cap";
    let rationale: string;
    if (refSpend > recLimit) {
      action = "trim";
      rationale = `Spend (${fmtMoney(refSpend, sym)}) is above ideal share; trim ~${fmtMoney(refSpend - recLimit, sym)}/mo to protect your ${investPct}% savings & investment pool.`;
    } else if (existingLim !== undefined) {
      action = "maintain";
      rationale = `Healthy ${r.tier} cap (${sharePct}% of income). Current month spent: ${fmtMoney(r.curSpent, sym)}.`;
    } else {
      action = "set_cap";
      rationale =
        fixedFloor > 0
          ? `Covers ${fmtMoney(fixedFloor, sym)} in recurring commitments plus buffer.`
          : `Recommended ${r.tier} monthly guardrail (${sharePct}% of income).`;
    }

    categoryRecommendations.push({
      category_name: r.cname,
      tier: r.tier,
      current_month_spent: fromCents(r.curSpent),
      historical_monthly_avg: fromCents(r.histAvg),
      existing_limit: existingLim !== undefined ? fromCents(existingLim) : null,
      recommended_limit: fromCents(recLimit),
      recommended_share_pct: sharePct,
      action,
      rationale,
    });
  }
  categoryRecommendations.sort(
    (a, b) => toCents(b.recommended_limit) - toCents(a.recommended_limit),
  );

  const avgMonthlySpend = toCents(snapshot.average_monthly_spending);
  const monthlyExpenseBaseline =
    avgMonthlySpend > 0
      ? avgMonthlySpend
      : needsRecommended > 0
        ? needsRecommended
        : Math.round(incomeBasis * 0.5);
  const emergencyFundTarget = monthlyExpenseBaseline * 3;
  const emergencyFundCurrent = toCents(snapshot.total_savings_accumulated);
  const emergencyCoverageMonths =
    monthlyExpenseBaseline > 0
      ? (emergencyFundCurrent / monthlyExpenseBaseline).toFixed(2)
      : "0.00";
  const emergencyReady =
    emergencyFundTarget > 0 && emergencyFundCurrent >= emergencyFundTarget;

  const [b1Pct, b2Pct, b3Pct] = emergencyReady ? [20, 60, 20] : [50, 35, 15];
  const b1Amt = Math.round(investRecommended * (b1Pct / 100));
  const b2Amt = Math.round(investRecommended * (b2Pct / 100));
  const b3Amt = Math.max(0, investRecommended - b1Amt - b2Amt);

  const investmentAllocations: InvestmentBucketRecommendation[] = [
    {
      bucket_name: "1. Emergency Liquid Reserve",
      vehicle_examples: "High-Yield Savings / Liquid Mutual Fund / Sweep-in FD",
      allocation_pct: b1Pct.toFixed(2),
      monthly_amount: fromCents(b1Amt),
      purpose: `Build protected 3-month safety buffer (${fmtMoney(emergencyFundCurrent, sym)} / ${fmtMoney(emergencyFundTarget, sym)} covered — ${emergencyCoverageMonths} mo).`,
    },
    {
      bucket_name: "2. Long-Term Equity Growth (SIP)",
      vehicle_examples: "Broad Index Funds (Nifty 50 / Sensex) & Flexi-Cap SIP",
      allocation_pct: b2Pct.toFixed(2),
      monthly_amount: fromCents(b2Amt),
      purpose:
        "Automate monthly SIP right after payday for 5+ year wealth compounding.",
    },
    {
      bucket_name: "3. Stability & Short-Term Goals",
      vehicle_examples: "Short-Duration Debt Fund / Recurring Deposit (RD) / Gold",
      allocation_pct: b3Pct.toFixed(2),
      monthly_amount: fromCents(b3Amt),
      purpose:
        "Low-volatility cushion for 1–3 year planned purchases and portfolio balance.",
    },
  ];

  const coachingNotes: string[] = [];
  let headline: string;
  if (incomeBasis <= 0) {
    headline =
      "Add your monthly salary or expected income so Balancio can size your exact 60/30/10 spending caps (10% monthly savings) and SIP plan.";
    coachingNotes.push(
      "Record a salary credit under Income (or enable Demo INR Data) to unlock rupee-exact category caps and investment buckets.",
    );
  } else {
    headline = `On ${fmtMoney(incomeBasis, sym)}/mo, cap Essentials at ${fmtMoney(needsRecommended, sym)} (${needsPct}%), Wants at ${fmtMoney(wantsRecommended, sym)} (${wantsPct}%), and invest ${fmtMoney(investRecommended, sym)}/mo (${investPct}%).`;
    if (!emergencyReady && emergencyFundTarget > 0) {
      const gap = Math.max(0, emergencyFundTarget - emergencyFundCurrent);
      coachingNotes.push(
        `Priority #1: Your emergency reserve covers ${emergencyCoverageMonths} month(s) (${fmtMoney(gap, sym)} short of 3-month target ${fmtMoney(emergencyFundTarget, sym)}). Route 50% (${fmtMoney(b1Amt, sym)}/mo) of savings into a Protected Liquid Goal first.`,
      );
    } else {
      coachingNotes.push(
        `Emergency buffer covers 3+ months! Shift into Wealth Acceleration: route 60% (${fmtMoney(b2Amt, sym)}/mo) of your investable surplus into broad-market Equity Index SIPs.`,
      );
    }
    const trimCats = categoryRecommendations.filter((c) => c.action === "trim");
    if (trimCats.length > 0) {
      const top = trimCats[0];
      const leak = Math.max(
        toCents(top.current_month_spent),
        toCents(top.historical_monthly_avg),
      );
      coachingNotes.push(
        `Biggest spending leak: ${top.category_name} (${fmtMoney(leak, sym)}). Capping it at ${fmtMoney(toCents(top.recommended_limit), sym)}/mo directly protects your investment target.`,
      );
    }
    coachingNotes.push(
      `Pay-Yourself-First Rule: Move ${fmtMoney(investRecommended, sym)} into savings/SIPs on payday, leaving ${fmtMoney(toCents(snapshot.daily_safe_to_spend), sym)}/day safe to spend for the next ${snapshot.days_until_payday} day(s).`,
    );
  }

  return {
    period_month: periodMonth,
    currency_code: snapshot.currency_code,
    currency_symbol: sym,
    income_basis: fromCents(incomeBasis),
    income_source: incomeSource,
    fixed_commitments_monthly: fromCents(fixedCommitmentsMonthly),
    needs_recommended: fromCents(needsRecommended),
    needs_pct: needsPct,
    wants_recommended: fromCents(wantsRecommended),
    wants_pct: wantsPct,
    invest_recommended: fromCents(investRecommended),
    invest_pct: investPct,
    recommended_daily_discretionary: fromCents(recommendedDailyDiscretionary),
    emergency_fund_target: fromCents(emergencyFundTarget),
    emergency_fund_current: fromCents(emergencyFundCurrent),
    emergency_coverage_months: emergencyCoverageMonths,
    headline,
    coaching_notes: coachingNotes,
    category_recommendations: categoryRecommendations,
    investment_allocations: investmentAllocations,
  };
}
