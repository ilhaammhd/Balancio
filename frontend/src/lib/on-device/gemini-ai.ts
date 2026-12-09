import {
  evaluateAffordability,
  fmtMoney,
  toCents,
  todayIsoDate,
} from "@/lib/on-device/financial-engine";
import { onDeviceDb } from "@/lib/on-device/ledger-db";
import type {
  AIMessage,
  AIStatus,
  Category,
  DashboardData,
  PendingActionPayload,
  SmartFinancialPlan,
  Transaction,
} from "@/lib/types";

const GEMINI_KEYS_STORAGE = "balancio_gemini_keys_v1";
const GEMINI_TIMEOUT_MS = 20_000;
const MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
];

const deadKeys = new Set<string>();
const cooldownUntil = new Map<string, number>();

export function getStoredGeminiKeysRaw(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(GEMINI_KEYS_STORAGE) || "";
}

export function setStoredGeminiKeysRaw(raw: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(GEMINI_KEYS_STORAGE, raw.trim());
  deadKeys.clear();
  cooldownUntil.clear();
}

export function parseConfiguredGeminiKeys(): string[] {
  // Keys come ONLY from user-entered on-device storage. Never fall back to a
  // NEXT_PUBLIC_* env var: those are baked into the shipped APK bundle.
  const raw = getStoredGeminiKeysRaw();
  const parts = raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter((k) => k.length > 15 && !k.toLowerCase().includes("your-"));
  return Array.from(new Set(parts));
}

function getHealthyKeys(): string[] {
  const all = parseConfiguredGeminiKeys();
  const now = Date.now();
  const ready = all.filter((k) => {
    if (deadKeys.has(k)) return false;
    const until = cooldownUntil.get(k) || 0;
    return now >= until;
  });
  if (ready.length > 0) return ready;
  // If all non-dead keys are in temporary cooldown, retry non-dead keys
  return all.filter((k) => !deadKeys.has(k));
}

export function getOnDeviceAiStatus(): AIStatus {
  const allKeys = parseConfiguredGeminiKeys();
  const healthy = getHealthyKeys();
  if (allKeys.length > 0 && healthy.length > 0) {
    return {
      llm_configured: true,
      provider: "gemini",
      model: MODELS[0],
      mode: "llm_tool_calling",
      total_keys: allKeys.length,
      active_keys: healthy.length,
      fallback_models: MODELS.slice(1),
      message: `On-Phone Gemini Active (${healthy.length}/${allKeys.length} key(s) ready with automatic quota failover).`,
    };
  }
  return {
    llm_configured: false,
    provider: "on-device",
    model: "Balancio Offline Engine",
    mode: "deterministic_fallback",
    total_keys: allKeys.length,
    active_keys: 0,
    fallback_models: MODELS,
    message:
      "Running 100% offline on-phone financial engine. Optional: paste free Google Gemini API key(s) in Settings for conversational LLM responses.",
  };
}

const MONTH_LONG_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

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

function formatHumanMonth(ym: string): string {
  const [y, m] = ym.slice(0, 7).split("-").map(Number);
  return m ? `${MONTH_LONG_NAMES[(m - 1) % 12]} ${y}` : ym;
}

function formatHumanDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return m
    ? `${String(d).padStart(2, "0")} ${MONTH_SHORT_NAMES[(m - 1) % 12]} ${y}`
    : iso;
}

function shiftIsoDays(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function parseCleanNumber(raw: string): number {
  return Number.parseFloat(raw.replace(/,/g, ""));
}

// Precompiled module-level regexes for zero per-message recompilation overhead
const RE_LOG_ACTION =
  /\b(?:add|record|log|spent|paid|bought|received|got|credited)\b[^0-9₹$€£]*[₹$€£]?\s*(\d[\d,]*(?:\.\d{1,2})?)/i;
const RE_IS_QUESTION =
  /^(?:can|could|should|would|will|how|what|when|where|why|is|am|do|did)\b|\?/i;
const RE_IS_INCOME =
  /\b(income|salary|received|got|credited|bonus|freelance|refund)\b/i;
const RE_APPLY_BUDGETS = /\b(?:apply|set)\b.*\b(?:budget|limit|cap|recommend)/i;
const RE_CREATE_GOAL =
  /\b(?:create|set|start|new)\b.*\b(?:goal|target)\b[^0-9₹$€£]*[₹$€£]?\s*(\d[\d,]*(?:\.\d{1,2})?)|\b(?:goal|target)\b[^0-9₹$€£]*[₹$€£]?\s*(\d[\d,]*(?:\.\d{1,2})?)/i;
const RE_EMI_QUERY = /\b(?:emi|installment|instalment|no-cost|months?\s+emi)\b/i;
const RE_WEEK_QUERY =
  /\b(?:this\s+week|last\s+week|weekly|past\s+7\s*days|7\s*days)\b/i;
const RE_BILLS_QUERY =
  /\b(?:upcoming\s+bills?|bills?\s+due|due\s+dates?|unpaid\s+bills?|commitments?|pending\s+bills?|when\s+is\s+(?:my\s+)?(?:rent|emi|bill|electricity|wifi))\b/i;
const RE_PAYDAY_QUERY =
  /\b(?:payday|next\s+salary|days?\s+(?:left|until|to)\s+(?:payday|salary)|will\s+(?:my\s+)?money\s+last|runway|safe\s+daily|per\s+day|daily\s+(?:limit|allowance|budget|safe))\b/i;
const RE_SAVINGS_QUERY =
  /\b(?:how\s+much\s+did\s+i\s+save|savings?\s+(?:rate|progress|status|target|goal|rule)|10%\s*(?:rule|saving|target)|am\s+i\s+saving)\b/i;
const RE_TODAY_SPEND = /\btoday\b.*\b(?:spend|spent|expense)|\b(?:spend|spent|expense).*\btoday\b/i;
const RE_AVG_SPEND = /\baverage\b.*\b(?:month|spend|expense)/i;
const RE_AFFORD =
  /\b(?:can\s+i|afford|spend|buy|purchase)\b[^0-9₹$€£]*[₹$€£]?\s*(\d[\d,]*(?:\.\d{1,2})?)/i;
const RE_PLAN_QUERY =
  /\b(?:invest|sip|limit|recommend|blueprint|60\/30\/10|50\/30\/20|allocate|plan|budget)\b/i;

const KEYWORD_CATEGORY_HINTS: ReadonlyArray<[RegExp, string]> = [
  [
    /\b(zomato|swiggy|food|lunch|dinner|breakfast|chai|tea|coffee|snack|grocery|groceries|restaurant|cafe)\b/i,
    "Food",
  ],
  [
    /\b(uber|ola|rapido|auto|cab|taxi|petrol|diesel|fuel|metro|bus|train|flight|toll|parking)\b/i,
    "Travel",
  ],
  [
    /\b(amazon|flipkart|myntra|ajio|clothes|shoes|dress|electronics|gadget|headphones|phone|shopping)\b/i,
    "Shopping",
  ],
  [
    /\b(electricity|water|gas|wifi|broadband|internet|mobile|recharge|dth|utility|bill)\b/i,
    "Bills",
  ],
  [
    /\b(netflix|spotify|youtube|icloud|prime|hotstar|ott|subscription|gym\s+membership)\b/i,
    "Subscriptions",
  ],
  [
    /\b(doctor|medicine|pharmacy|medical|hospital|clinic|health|test)\b/i,
    "Healthcare",
  ],
  [/\b(rent|landlord|pg|hostel)\b/i, "Rent"],
  [/\b(emi|loan|installment)\b/i, "Loan Repayment"],
];

function inferCategoryFromPrompt(
  prompt: string,
  lower: string,
  categories: Category[],
  isIncome: boolean,
): string {
  for (const c of categories) {
    if (lower.includes(c.name.toLowerCase())) {
      return c.name;
    }
  }
  if (isIncome) return "Salary";
  for (const [regex, targetName] of KEYWORD_CATEGORY_HINTS) {
    if (regex.test(prompt)) {
      const existing = categories.find(
        (c) => c.name.toLowerCase() === targetName.toLowerCase(),
      );
      return existing ? existing.name : targetName;
    }
  }
  return "Food";
}

interface ChatContext {
  dash: DashboardData;
  txs: Transaction[];
  categories: Category[];
  getPlan: () => SmartFinancialPlan;
}

function buildChatContext(
  activeMonth?: string,
  aiConfigured = false,
): ChatContext {
  return onDeviceDb.getChatContext(activeMonth, aiConfigured);
}

/**
 * Fast O(1) check for 1-tap confirmable write proposals (add transaction,
 * apply recommended budgets, create savings goal). Runs before LLM/Q&A.
 */
function tryParseActionProposal(
  prompt: string,
  ctx: ChatContext,
): { content: string; pendingAction: PendingActionPayload } | null {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const sym = ctx.dash.snapshot.currency_symbol || "₹";

  // 1. Apply recommended spending limits
  if (RE_APPLY_BUDGETS.test(trimmed)) {
    const plan = ctx.getPlan();
    return {
      content: `I prepared **${plan.category_recommendations.length}** monthly category limits for **${formatHumanMonth(plan.period_month)}** based on your **${sym}${Number(plan.income_basis).toLocaleString("en-IN")}** income.\n\nTap **Confirm & Record** below to apply them.`,
      pendingAction: {
        action_type: "apply_recommended_budgets",
        summary: `Apply ${plan.category_recommendations.length} recommended monthly spending limits for ${plan.period_month}`,
        data: { period_month: plan.period_month },
      },
    };
  }

  // 2. Create savings goal ("create goal 100000 for Emergency Fund")
  if (/\b(?:create|set|start|new)\b/i.test(trimmed)) {
    const goalMatch = trimmed.match(RE_CREATE_GOAL);
    const rawGoalAmt = goalMatch?.[1] || goalMatch?.[2];
    if (rawGoalAmt) {
      const targetAmt = parseCleanNumber(rawGoalAmt);
      if (Number.isFinite(targetAmt) && targetAmt > 0) {
        const forMatch = trimmed.match(/\bfor\s+([a-zA-Z0-9 &/-]{2,32})$/i);
        const goalName = forMatch ? forMatch[1].trim() : "Protected Savings Goal";
        return {
          content: `Ready to create **${goalName}** with a target of **${sym}${targetAmt.toLocaleString("en-IN")}**.\n\nTap **Confirm & Record** below to save it.`,
          pendingAction: {
            action_type: "create_savings_goal",
            summary: `Create ${goalName} (${sym}${targetAmt.toFixed(2)})`,
            data: {
              name: goalName,
              target_amount: targetAmt,
            },
          },
        };
      }
    }
  }

  // 3. Log an expense or income (skip if phrased as a question like "How much did I spend...")
  if (!RE_IS_QUESTION.test(trimmed)) {
    const addMatch = trimmed.match(RE_LOG_ACTION);
    if (addMatch) {
      const amount = parseCleanNumber(addMatch[1]);
      if (Number.isFinite(amount) && amount > 0) {
        const isIncome = RE_IS_INCOME.test(trimmed);
        const matchedCat = inferCategoryFromPrompt(
          trimmed,
          lower,
          ctx.categories,
          isIncome,
        );
        const today = todayIsoDate();
        const occDate = /\byesterday\b/i.test(trimmed)
          ? shiftIsoDays(today, -1)
          : today;

        return {
          content: `Ready to save **${sym}${amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}** as ${isIncome ? "income" : "an expense"} under **${matchedCat}** (${formatHumanDate(occDate)}).\n\nTap **Confirm & Record** below to add it to your ledger.`,
          pendingAction: {
            action_type: "add_transaction",
            summary: `Record ${isIncome ? "Income" : "Expense"}: ${sym}${amount.toFixed(2)} (${matchedCat})`,
            data: {
              type: isIncome ? "income" : "expense",
              amount,
              category_name: matchedCat,
              occurred_on: occDate,
            },
          },
        };
      }
    }
  }

  return null;
}

/**
 * Rich, 100% offline financial intelligence engine grounded strictly in the
 * user's live balance, upcoming bills, 10% monthly savings rule, and habits.
 */
function buildOfflineAnswer(prompt: string, ctx: ChatContext): string {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const { dash, txs } = ctx;
  const snap = dash.snapshot;
  const sym = snap.currency_symbol || "₹";
  const monthLabel = formatHumanMonth(snap.period_month);
  const paydayLabel = formatHumanDate(snap.effective_payday);

  // 1. EMI / Installment & Cash-vs-EMI Comparison
  if (RE_EMI_QUERY.test(trimmed)) {
    const tenureMatch = trimmed.match(/(\d{1,2})\s*(?:-|\s)?\s*(?:months?|mo|m)\b/i);
    const rateMatch = trimmed.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/);
    const downMatch = trimmed.match(
      /down\s*payment[^0-9₹$€£]*[₹$€£]?\s*(\d[\d,]*(?:\.\d{1,2})?)/i,
    );
    const allMoneyMatches = Array.from(
      trimmed.matchAll(/[₹$€£]\s*(\d[\d,]*(?:\.\d{1,2})?)|\b(\d{4,9}(?:\.\d{1,2})?)\b/g),
    )
      .map((m) => parseCleanNumber(m[1] || m[2] || "0"))
      .filter((n) => Number.isFinite(n) && n > 0);

    const totalPrice = allMoneyMatches[0] || 30000;
    const tenure = tenureMatch
      ? Math.max(1, Number.parseInt(tenureMatch[1], 10))
      : 6;
    const annualRate = rateMatch ? Number.parseFloat(rateMatch[1]) : 0;
    const downPayment = downMatch
      ? Math.min(totalPrice, parseCleanNumber(downMatch[1]))
      : 0;
    const principal = Math.max(0, totalPrice - downPayment);
    const monthlyRate = annualRate / 12 / 100;
    const emi =
      principal <= 0
        ? 0
        : monthlyRate <= 0
          ? principal / tenure
          : (principal * monthlyRate * Math.pow(1 + monthlyRate, tenure)) /
            (Math.pow(1 + monthlyRate, tenure) - 1);
    const totalInterest = Math.max(0, emi * tenure - principal);

    const discNow = Math.max(0, Number.parseFloat(snap.discretionary_remaining) || 0);
    const incomeBasis = Math.max(
      Number.parseFloat(snap.monthly_income) || 0,
      Number.parseFloat(dash.profile.monthly_income_expected || "0") || 0,
    );
    const existingBills = dash.upcoming_commitments.reduce(
      (s, c) => s + (Number.parseFloat(c.amount) || 0),
      0,
    );
    const tenPctSavings = incomeBasis * 0.1;
    const newFixedLoad = existingBills + emi;
    const roomAfterSavings =
      incomeBasis > 0
        ? incomeBasis - newFixedLoad - tenPctSavings
        : discNow - downPayment - emi;

    const recommendation =
      discNow >= totalPrice && annualRate > 0
        ? `You already have **${fmtMoney(toCents(discNow), sym)}** in free cash — paying upfront saves **${fmtMoney(toCents(totalInterest), sym)}** in interest while still protecting your bills.`
        : roomAfterSavings >= 0 && downPayment <= discNow
          ? `This **${tenure}-month EMI** fits your monthly cashflow while keeping your **10% monthly savings** (${fmtMoney(toCents(tenPctSavings), sym)}/mo) protected.`
          : `Caution: **${fmtMoney(toCents(emi), sym)}/mo** pushes your fixed bills too high and risks squeezing your **10% monthly savings** — consider a smaller price or waiting ${Math.max(2, Math.ceil(principal / Math.max(1, emi * 1.2)))} months.`;

    return `### EMI vs Cash Analysis (${fmtMoney(toCents(totalPrice), sym)})\n${recommendation}\n- **Monthly EMI (${tenure}m @ ${annualRate}%):** **${fmtMoney(toCents(emi), sym)}/mo**\n- **Extra Interest Cost:** ${fmtMoney(toCents(totalInterest), sym)} (Total: ${fmtMoney(toCents(emi * tenure + downPayment), sym)})\n- **New Fixed Monthly Bills:** ${fmtMoney(toCents(newFixedLoad), sym)}/mo\n- **Free Cash Buffer Today:** ${fmtMoney(toCents(discNow), sym)}`;
  }

  // 2. Weekly Spending & Week-over-Week Habit Comparison
  if (RE_WEEK_QUERY.test(trimmed)) {
    const today = snap.as_of_date || todayIsoDate();
    const thisWeekStart = shiftIsoDays(today, -6);
    const prevWeekEnd = shiftIsoDays(today, -7);
    const prevWeekStart = shiftIsoDays(today, -13);

    let thisWeekCents = 0;
    let prevWeekCents = 0;
    const weekCats = new Map<string, number>();

    for (const tx of txs) {
      if (tx.type !== "expense" && tx.type !== "deduction") continue;
      const occ = tx.occurred_on.slice(0, 10);
      const c = toCents(tx.amount);
      if (occ >= thisWeekStart && occ <= today) {
        thisWeekCents += c;
        weekCats.set(tx.category_name, (weekCats.get(tx.category_name) || 0) + c);
      } else if (occ >= prevWeekStart && occ <= prevWeekEnd) {
        prevWeekCents += c;
      }
    }

    const safeWeekCents = toCents(snap.daily_safe_to_spend) * 7;
    const topWeekCat = Array.from(weekCats.entries()).sort((a, b) => b[1] - a[1])[0];
    const diffTrend =
      prevWeekCents > 0
        ? `${thisWeekCents <= prevWeekCents ? "Down" : "Up"} **${Math.abs(Math.round(((thisWeekCents - prevWeekCents) / prevWeekCents) * 100))}%** vs previous 7 days (${fmtMoney(prevWeekCents, sym)})`
        : "No expenses recorded in the previous 7 days";

    return `### 7-Day Spending & Habit Check\n- **Last 7 Days Spent:** **${fmtMoney(thisWeekCents, sym)}**\n- **Safe 7-Day Pace:** ${fmtMoney(safeWeekCents, sym)} (${thisWeekCents <= safeWeekCents ? "On safe pace" : `Over safe pace by ${fmtMoney(thisWeekCents - safeWeekCents, sym)}`})\n- **Week-over-Week Trend:** ${diffTrend}${topWeekCat ? `\n- **Top Category This Week:** **${topWeekCat[0]}** (${fmtMoney(topWeekCat[1], sym)})` : ""}`;
  }

  // 3. Upcoming Bills & Due Dates
  if (RE_BILLS_QUERY.test(trimmed)) {
    const bills = dash.upcoming_commitments;
    if (bills.length === 0) {
      return `### Upcoming Bills\nYou have **no unpaid bills** scheduled right now. Add Rent, EMI, Wi-Fi, or Electricity in **Bills & Expenses** so Balancio locks them automatically before daily safe spend.`;
    }
    const lines = bills
      .slice(0, 6)
      .map(
        (b) =>
          `- **${b.title}**: **${fmtMoney(toCents(b.amount), sym)}** — due **${formatHumanDate(b.next_due_date)}**`,
      )
      .join("\n");
    const lockedBills = toCents(snap.reserved_commitments);
    const avail = toCents(snap.available_balance);
    return `### Upcoming Unpaid Bills (${bills.length})\n${lines}\n\n- **Locked Before Safe Spend:** **${fmtMoney(lockedBills, sym)}**\n- **Coverage Status:** ${avail >= lockedBills ? `100% covered by your ${fmtMoney(avail, sym)} balance` : `Shortfall of ${fmtMoney(lockedBills - avail, sym)} — avoid non-essential spending`}`;
  }

  // 4. Payday Countdown & Runway ("When is payday?", "Will my money last?")
  if (RE_PAYDAY_QUERY.test(trimmed)) {
    return `### Payday Runway & Safe Daily Spend\n- **Next Payday:** **${paydayLabel}** (**${snap.days_until_payday} days** left)\n- **Total Balance Today:** ${fmtMoney(toCents(snap.available_balance), sym)}\n- **Locked for Bills & Savings:** ${fmtMoney(toCents(snap.reserved_commitments) + toCents(snap.protected_savings_reserved), sym)}\n- **Free Cash Until Payday:** **${fmtMoney(toCents(snap.discretionary_remaining), sym)}**\n- **Safe Daily Allowance:** **${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day**\n- **Runway Verdict:** ${snap.will_last_until_payday ? "Your current spending pace will last comfortably until payday." : "Your current monthly burn pace is tight — stick close to your daily safe allowance."}`;
  }

  // 5. Today's spending query
  if (RE_TODAY_SPEND.test(trimmed)) {
    const todayCents = toCents(snap.today_spending);
    const safeCents = toCents(snap.daily_safe_to_spend);
    const statusLine =
      safeCents > 0
        ? todayCents <= safeCents
          ? `You still have **${fmtMoney(safeCents - todayCents, sym)}** left inside today's safe allowance.`
          : `You are **${fmtMoney(todayCents - safeCents, sym)}** above today's safe daily target.`
        : "Add cash or salary to unlock your daily safe target.";
    return `### Today's Spending\nToday's recorded spending is **${fmtMoney(todayCents, sym)}**.\n- **Safe Daily Limit:** ${fmtMoney(safeCents, sym)}/day\n- **This Month Total Spent:** ${fmtMoney(toCents(snap.total_expenses), sym)}\n- **Status:** ${statusLine}`;
  }

  // 6. Average monthly spending query
  if (RE_AVG_SPEND.test(trimmed)) {
    return `### Average Monthly Spending\nYour average monthly spending is **${fmtMoney(toCents(snap.average_monthly_spending), sym)}** across **${snap.active_spending_months}** active month(s).\n- **This Month (${monthLabel}):** ${fmtMoney(toCents(snap.total_expenses), sym)}\n- **Safe Daily Limit:** ${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day`;
  }

  // 7. 10% Monthly Savings Progress & Goals Check
  if (RE_SAVINGS_QUERY.test(trimmed)) {
    const inc = toCents(snap.monthly_income) || toCents(dash.profile.monthly_income_expected);
    const tenPct = Math.round(inc * 0.1);
    const netSaved = Math.max(0, toCents(snap.monthly_net_savings));
    const goalContrib = toCents(snap.monthly_savings_contributed);
    const effectiveSaved = Math.max(netSaved, goalContrib);
    const goalLines = dash.savings_goals
      .slice(0, 4)
      .map(
        (g) =>
          `- **${g.name}**: ${fmtMoney(toCents(g.current_amount), sym)} / ${fmtMoney(toCents(g.target_amount), sym)} (**${g.progress_pct}%**)`,
      )
      .join("\n");

    return `### 10% Monthly Savings & Goals (${monthLabel})\n- **Saved This Month:** **${fmtMoney(effectiveSaved, sym)}** (${snap.savings_rate_pct}% savings rate)\n- **10% Monthly Target:** ${tenPct > 0 ? `${fmtMoney(tenPct, sym)}/mo (${effectiveSaved >= tenPct ? "Target met" : `${fmtMoney(tenPct - effectiveSaved, sym)} remaining`})` : "Add monthly salary to size your 10% benchmark"}\n- **Protected Reserves Locked:** ${fmtMoney(toCents(snap.protected_savings_reserved), sym)}${goalLines ? `\n\n### Active Savings Goals\n${goalLines}` : ""}`;
  }

  // 8. One-Time Affordability Check ("can i spend 3000", "afford 5000")
  const affordMatch = trimmed.match(RE_AFFORD);
  if (affordMatch) {
    const amt = parseCleanNumber(affordMatch[1]);
    if (Number.isFinite(amt) && amt > 0) {
      const res = evaluateAffordability(snap, amt);
      return `### Can You Spend ${fmtMoney(toCents(amt), sym)}?\n${String(res.verdict)}\n- **Free Cash Before:** ${fmtMoney(toCents(snap.discretionary_remaining), sym)}\n- **Free Cash After:** ${fmtMoney(toCents(String(res.discretionary_after)), sym)}\n- **New Safe Daily Limit:** ${fmtMoney(toCents(String(res.daily_safe_spend_after)), sym)}/day (${snap.days_until_payday} days until ${paydayLabel})`;
    }
  }

  // 9. Specific Category Habit Deep-Dive ("how much did I spend on Food?", "Shopping spending")
  const askedCategory = ctx.categories.find(
    (c) =>
      c.kind !== "income" &&
      new RegExp(`\\b${c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
        trimmed,
      ),
  );
  if (
    askedCategory &&
    /\b(spend|spent|spending|much|habit|total|expense|cost|month|category)\b/i.test(
      lower,
    )
  ) {
    const catLower = askedCategory.name.toLowerCase();
    const monthItem = snap.category_breakdown.find(
      (c) => c.category_name.toLowerCase() === catLower,
    );
    const budgetStatus = snap.budget_statuses.find(
      (b) => b.category_name.toLowerCase() === catLower,
    );
    const planRec = ctx
      .getPlan()
      .category_recommendations.find(
        (r) => r.category_name.toLowerCase() === catLower,
      );

    const monthAmt = monthItem ? toCents(monthItem.amount) : 0;
    const sharePct = monthItem ? `${Math.round(Number(monthItem.share_pct))}%` : "0%";
    const histAvg = planRec ? toCents(planRec.historical_monthly_avg) : monthAmt;

    return `### ${askedCategory.name} Spending Habits (${monthLabel})\n- **Spent This Month:** **${fmtMoney(monthAmt, sym)}** (${sharePct} of monthly spending)\n- **Historical Monthly Average:** ${fmtMoney(histAvg, sym)}/mo${
      budgetStatus
        ? `\n- **Monthly Budget Limit:** ${fmtMoney(toCents(budgetStatus.limit_amount), sym)} (**${budgetStatus.utilization_pct}% used**, ${
            budgetStatus.status === "exceeded"
              ? `exceeded by ${fmtMoney(Math.abs(toCents(budgetStatus.remaining_amount)), sym)}`
              : `${fmtMoney(toCents(budgetStatus.remaining_amount), sym)} left`
          })`
        : planRec
          ? `\n- **Recommended Monthly Limit:** ${fmtMoney(toCents(planRec.recommended_limit), sym)}/mo`
          : ""
    }`;
  }

  // 10. Spending Limits & 60/30/10 Investment Plan
  if (RE_PLAN_QUERY.test(trimmed)) {
    const plan = ctx.getPlan();
    if (
      toCents(plan.income_basis) <= 0 &&
      plan.category_recommendations.length === 0
    ) {
      return `### Your 60 / 30 / 10 Spend & Invest Plan\nAdd your monthly salary or current cash first so I can calculate exact rupee caps for you.\n- **60% Essentials:** Rent, bills, groceries, and travel\n- **30% Lifestyle:** Dining, shopping, and personal wants\n- **10% Monthly Savings:** Emergency reserve and monthly SIP\n\nTap **Get Started** on Home (or say **"Add 45000 salary"** right here) to unlock your exact numbers.`;
    }

    const topCaps = plan.category_recommendations
      .slice(0, 5)
      .map(
        (c) =>
          `- **${c.category_name}** (${c.tier}): Limit **${fmtMoney(toCents(c.recommended_limit), sym)}/mo** (spent ${fmtMoney(toCents(c.current_month_spent), sym)})`,
      )
      .join("\n");
    const buckets = plan.investment_allocations
      .map(
        (b) =>
          `- **${b.bucket_name} (${b.allocation_pct}%)**: **${fmtMoney(toCents(b.monthly_amount), sym)}/mo** — ${b.vehicle_examples}`,
      )
      .join("\n");

    return `### Spend & Invest Plan (${formatHumanMonth(plan.period_month)})\n${plan.headline}\n\n### Recommended Category Limits\n${topCaps}\n\n### 10% Monthly Savings & Investment Split (${fmtMoney(toCents(plan.invest_recommended), sym)}/mo)\n${buckets}\n\nSay **"Apply recommended budgets"** to set these limits automatically.`;
  }

  // 11. Friendly empty-vault guide when no money or transactions exist yet
  const hasAnyMoney =
    toCents(snap.available_balance) !== 0 ||
    toCents(snap.monthly_income) > 0 ||
    toCents(snap.total_expenses) > 0;

  if (!hasAnyMoney) {
    return `### Let's Set Up Your Money\nYour balance is currently **${sym}0.00** because no cash or salary has been added yet.\n- Tap **Get Started** on the Home screen (or **Try Demo**) to load numbers in seconds\n- Say **"Add 50000 salary"** to log your monthly income\n- Say **"Spent 350 on Food"** to log an expense`;
  }

  // 12. Clean plain-English financial snapshot & top habits summary
  const topCats = snap.category_breakdown
    .slice(0, 4)
    .map(
      (c) =>
        `- **${c.category_name}**: ${fmtMoney(toCents(c.amount), sym)} (${Math.round(Number(c.share_pct))}%)`,
    )
    .join("\n");

  return `### Financial Summary (${monthLabel})\n- **Total Balance:** ${fmtMoney(toCents(snap.available_balance), sym)}\n- **Kept Aside for Bills & Savings:** ${fmtMoney(toCents(snap.reserved_commitments) + toCents(snap.protected_savings_reserved), sym)}\n- **Free to Spend:** ${fmtMoney(toCents(snap.discretionary_remaining), sym)}\n- **Safe Daily Limit:** **${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day** (${snap.days_until_payday} days until ${paydayLabel})\n- **This Month:** ${fmtMoney(toCents(snap.monthly_income), sym)} income / ${fmtMoney(toCents(snap.total_expenses), sym)} spent (${snap.savings_rate_pct}% saved)${topCats ? `\n\n### Top Spending Categories\n${topCats}` : ""}`;
}

type GeminiTurn = { role: "user" | "model"; parts: { text: string }[] };

/**
 * Gemini requires the conversation to start with a `user` turn and to
 * alternate roles. Drop leading `model` turns and merge consecutive
 * same-role turns so we never trigger a 400.
 */
function sanitizeHistory(history: AIMessage[], prompt: string): GeminiTurn[] {
  const turns: GeminiTurn[] = [];
  const raw = [
    ...history.slice(-6).map((m) => ({
      role: (m.role === "assistant" ? "model" : "user") as GeminiTurn["role"],
      text: m.content || "",
    })),
    { role: "user" as const, text: prompt },
  ];
  for (const t of raw) {
    if (!t.text.trim()) continue;
    if (turns.length === 0 && t.role === "model") continue;
    const last = turns[turns.length - 1];
    if (last && last.role === t.role) {
      last.parts[0].text = `${last.parts[0].text}\n\n${t.text}`;
    } else {
      turns.push({ role: t.role, parts: [{ text: t.text }] });
    }
  }
  return turns;
}

async function callGeminiWithFailover(
  prompt: string,
  history: AIMessage[],
  ctx: ChatContext,
): Promise<string | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return null;
  }
  const keys = getHealthyKeys();
  if (keys.length === 0) return null;

  const { dash } = ctx;
  const plan = ctx.getPlan();

  const systemInstruction = `You are Balancio, a calm, exact Personal AI Accountant running privately on the user's Android phone.
STRICT RULES:
1. NEVER invent or guess numbers. Use ONLY the exact ledger JSON context below.
2. Always quote exact currency (${dash.snapshot.currency_symbol}) amounts.
3. Keep answers concise, clear, and actionable in Markdown bullet points.

LIVE LEDGER SNAPSHOT:
${JSON.stringify({
  snapshot: dash.snapshot,
  upcoming_commitments: dash.upcoming_commitments,
  savings_goals: dash.savings_goals,
  spend_and_invest_plan: plan,
})}
`;

  const contents = sanitizeHistory(history, prompt);
  const body = JSON.stringify({
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents,
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 700,
    },
  });

  for (const key of keys) {
    let keyIsDead = false;
    for (const model of MODELS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": key,
            },
            body,
            signal: controller.signal,
          },
        );

        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> };
            }>;
          };
          const text = data.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || "")
            .join("")
            .trim();
          if (text) return text;
        } else if (
          res.status === 401 ||
          res.status === 403 ||
          res.status === 400
        ) {
          const errText = await res.text();
          if (
            /API_KEY_INVALID|expired|permission/i.test(errText) ||
            res.status !== 400
          ) {
            deadKeys.add(key);
            keyIsDead = true;
            break; // rotate immediately to next API key
          }
        }
        // 429 / 5xx / empty candidates -> try next fallback model
      } catch (err) {
        const aborted =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError");
        if (aborted) {
          // Timeout is transient: try the next model on this key
          continue;
        }
        // Network error -> move on to next key (or offline engine)
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    if (!keyIsDead) cooldownUntil.set(key, Date.now() + 60_000);
  }

  return null;
}

export async function sendOnDeviceAiChat(payload: {
  message: string;
  conversation_id?: string;
  active_month?: string;
}): Promise<{
  conversation_id: string;
  user_message: AIMessage;
  assistant_message: AIMessage;
  data_mutated: boolean;
}> {
  const conv = onDeviceDb.ensureConversation(
    payload.conversation_id,
    payload.message,
  );
  const history = onDeviceDb.listMessages(conv.id);

  const userMsg = onDeviceDb.appendMessage({
    conversation_id: conv.id,
    role: "user",
    content: payload.message,
    tool_name: null,
    tool_result: null,
    requires_confirmation: false,
    confirmation_status: null,
    pending_action: null,
  });

  // Compute the dashboard snapshot ONCE; `getPlan()` stays lazy unless needed.
  const ctx = buildChatContext(payload.active_month, true);

  // 1. Fast O(1) check for confirmable write actions (add tx / apply budgets / create goal)
  const proposal = tryParseActionProposal(payload.message, ctx);
  if (proposal) {
    const assistantMsg = onDeviceDb.appendMessage({
      conversation_id: conv.id,
      role: "assistant",
      content: proposal.content,
      tool_name: proposal.pendingAction.action_type,
      tool_result: proposal.pendingAction.data,
      requires_confirmation: true,
      confirmation_status: "pending",
      pending_action: proposal.pendingAction,
    });
    return {
      conversation_id: conv.id,
      user_message: userMsg,
      assistant_message: assistantMsg,
      data_mutated: false,
    };
  }

  // 2. Try online multi-key Gemini first; only build offline Q&A if offline or fallback
  const llmReply = await callGeminiWithFailover(payload.message, history, ctx);
  const finalContent = llmReply ?? buildOfflineAnswer(payload.message, ctx);

  const assistantMsg = onDeviceDb.appendMessage({
    conversation_id: conv.id,
    role: "assistant",
    content: finalContent,
    tool_name: llmReply ? "gemini_on_device" : "offline_engine",
    tool_result: null,
    requires_confirmation: false,
    confirmation_status: null,
    pending_action: null,
  });

  return {
    conversation_id: conv.id,
    user_message: userMsg,
    assistant_message: assistantMsg,
    data_mutated: false,
  };
}
