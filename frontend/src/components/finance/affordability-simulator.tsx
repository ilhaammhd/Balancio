"use client";

import * as React from "react";
import {
  AlertTriangle,
  Bot,
  Calculator,
  CalendarPlus,
  CheckCircle2,
  CreditCard,
  ShieldAlert,
  ShoppingBag,
} from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn, formatCurrency, localIsoDate } from "@/lib/utils";

type SimMode = "one_time" | "emi";

const PURCHASE_PRESETS = [1000, 2500, 5000, 15000, 30000];
const TENURE_OPTIONS = [3, 6, 9, 12, 18, 24];
const RATE_PRESETS = [
  { label: "0% No-Cost", value: "0" },
  { label: "12%", value: "12" },
  { label: "15%", value: "15" },
  { label: "18%", value: "18" },
];

function nextMonthIsoDate(dueDay: number): string {
  const now = new Date();
  const y = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
  const m1 = now.getMonth() === 11 ? 1 : now.getMonth() + 2;
  const maxDay = new Date(y, m1, 0).getDate();
  const clamped = Math.min(Math.max(1, dueDay), maxDay);
  return `${y}-${String(m1).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
}

export function AffordabilitySimulator() {
  const { dashboard, askAccountant, notifyDataMutated, showToast } =
    useFinance();

  const snap = dashboard?.snapshot;
  const profile = dashboard?.profile;
  const currency = snap?.currency_code || "INR";
  const sym = snap?.currency_symbol || "₹";

  const [mode, setMode] = React.useState<SimMode>("one_time");
  const [itemName, setItemName] = React.useState("");

  // One-time purchase state
  const [purchaseAmt, setPurchaseAmt] = React.useState("5000");

  // EMI state
  const [emiTotalPrice, setEmiTotalPrice] = React.useState("30000");
  const [downPayment, setDownPayment] = React.useState("0");
  const [tenureMonths, setTenureMonths] = React.useState(6);
  const [annualRate, setAnnualRate] = React.useState("0");
  const [emiDueDay, setEmiDueDay] = React.useState("5");

  const [busy, setBusy] = React.useState(false);

  // Baseline financial numbers from live snapshot
  const discretionaryNow = Math.max(
    0,
    Number.parseFloat(snap?.discretionary_remaining || "0") || 0,
  );
  const dailySafeNow = Math.max(
    0,
    Number.parseFloat(snap?.daily_safe_to_spend || "0") || 0,
  );
  const daysLeft = Math.max(1, snap?.days_until_payday || 1);
  const reservedBills =
    Number.parseFloat(snap?.reserved_commitments || "0") || 0;
  const protectedSavings =
    Number.parseFloat(snap?.protected_savings_reserved || "0") || 0;
  const lockedTotal = reservedBills + protectedSavings;

  const monthlyIncomeBasis = Math.max(
    Number.parseFloat(snap?.monthly_income || "0") || 0,
    Number.parseFloat(profile?.monthly_income_expected || "0") || 0,
  );
  const existingMonthlyBills = (dashboard?.upcoming_commitments || []).reduce(
    (acc, c) => acc + (Number.parseFloat(c.amount) || 0),
    0,
  );

  // --- Mode 1: One-Time Purchase Calculations ---
  const oneTimeVal = Math.max(0, Number.parseFloat(purchaseAmt || "0") || 0);
  const sliderMaxOneTime = Math.max(
    50000,
    Math.ceil(Math.max(discretionaryNow * 1.5, oneTimeVal, 10000) / 5000) *
      5000,
  );
  const discretionaryAfterBuy = discretionaryNow - oneTimeVal;
  const dailySafeAfterBuy =
    discretionaryAfterBuy > 0 ? discretionaryAfterBuy / daysLeft : 0;
  const dailyDropOneTime = Math.max(0, dailySafeNow - dailySafeAfterBuy);
  const daysEquivalent =
    dailySafeNow > 0 ? Math.ceil(oneTimeVal / dailySafeNow) : 0;

  const oneTimeStatus: "safe" | "tight" | "risk" =
    discretionaryAfterBuy < 0
      ? "risk"
      : dailySafeNow > 0 && dailySafeAfterBuy < dailySafeNow * 0.5
        ? "tight"
        : "safe";

  // --- Mode 2: Monthly EMI Calculations ---
  const totalPriceVal = Math.max(
    0,
    Number.parseFloat(emiTotalPrice || "0") || 0,
  );
  const downVal = Math.min(
    totalPriceVal,
    Math.max(0, Number.parseFloat(downPayment || "0") || 0),
  );
  const principal = Math.max(0, totalPriceVal - downVal);
  const rateNum = Math.max(0, Number.parseFloat(annualRate || "0") || 0);
  const monthlyRate = rateNum / 12 / 100;

  const monthlyEmi = React.useMemo(() => {
    if (principal <= 0 || tenureMonths <= 0) return 0;
    if (monthlyRate <= 0) return principal / tenureMonths;
    const factor = Math.pow(1 + monthlyRate, tenureMonths);
    return (principal * monthlyRate * factor) / (factor - 1);
  }, [principal, tenureMonths, monthlyRate]);

  const totalEmiOutflow = monthlyEmi * tenureMonths + downVal;
  const totalInterest = Math.max(0, monthlyEmi * tenureMonths - principal);
  const monthlyDailyReduction = monthlyEmi / 30;
  const tenPctSavingsRule =
    monthlyIncomeBasis > 0 ? monthlyIncomeBasis * 0.1 : 0;
  const sixtyPctEssentialsCap =
    monthlyIncomeBasis > 0 ? monthlyIncomeBasis * 0.6 : 0;
  const newMonthlyFixedTotal = existingMonthlyBills + monthlyEmi;
  const freeAfterFixedAndSavings =
    monthlyIncomeBasis > 0
      ? monthlyIncomeBasis - newMonthlyFixedTotal - tenPctSavingsRule
      : discretionaryNow - downVal - monthlyEmi;

  const emiStatus: "safe" | "tight" | "risk" =
    downVal > discretionaryNow || freeAfterFixedAndSavings < 0
      ? "risk"
      : (sixtyPctEssentialsCap > 0 &&
            newMonthlyFixedTotal > sixtyPctEssentialsCap) ||
          (monthlyIncomeBasis > 0 && monthlyEmi > monthlyIncomeBasis * 0.2)
        ? "tight"
        : "safe";

  async function handleLogOneTimePurchase() {
    if (oneTimeVal <= 0) return;
    setBusy(true);
    try {
      await api.createTransaction({
        type: "expense",
        amount: Math.round(oneTimeVal * 100) / 100,
        category_name: "Shopping",
        occurred_on: localIsoDate(),
        merchant: itemName.trim() || "Planned Purchase",
        notes: "Logged from Affordability Simulator",
      });
      notifyDataMutated();
      showToast("Purchase logged — safe daily spend updated.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEmiCommitment() {
    if (monthlyEmi <= 0) return;
    setBusy(true);
    try {
      const dueDayInt = Math.min(
        31,
        Math.max(1, Number.parseInt(emiDueDay, 10) || 5),
      );
      const label = itemName.trim()
        ? `${itemName.trim()} EMI (${tenureMonths}m)`
        : `Monthly EMI (${tenureMonths}m)`;
      await api.createCommitment({
        title: label,
        amount: Math.round(monthlyEmi * 100) / 100,
        category_name: "Loan Repayment",
        due_day: dueDayInt,
        next_due_date: nextMonthIsoDate(dueDayInt),
        frequency: "monthly",
        reserve_in_safe_spend: true,
        notes: `Principal ${sym}${Math.round(principal).toLocaleString("en-IN")} @ ${rateNum}% for ${tenureMonths} months`,
      });
      if (downVal > 0) {
        await api.createTransaction({
          type: "expense",
          amount: Math.round(downVal * 100) / 100,
          category_name: "Shopping",
          occurred_on: localIsoDate(),
          merchant: itemName.trim() || "EMI Down Payment",
          notes: `Down payment for ${label}`,
        });
      }
      notifyDataMutated();
      showToast("Monthly EMI reserved in Upcoming Bills.");
    } finally {
      setBusy(false);
    }
  }

  function handleAskAi() {
    const cleanName = itemName.trim() || "this purchase";
    if (mode === "one_time") {
      askAccountant(
        `Can I afford ${sym}${Math.round(oneTimeVal).toLocaleString("en-IN")} for ${cleanName} right now without hurting my bills or 10% monthly savings?`,
      );
    } else {
      askAccountant(
        `Should I buy ${cleanName} (${sym}${Math.round(totalPriceVal).toLocaleString("en-IN")}) on a ${tenureMonths}-month EMI at ${rateNum}% interest (${sym}${Math.round(monthlyEmi).toLocaleString("en-IN")}/month, down payment ${sym}${Math.round(downVal).toLocaleString("en-IN")}), or wait and save?`,
      );
    }
  }

  const activeStatus = mode === "one_time" ? oneTimeStatus : emiStatus;

  return (
    <div className="space-y-4">
      {/* Top Mode Switcher */}
      <div className="solid-surface rounded-3xl p-3.5">
        <div className="flex items-center gap-2.5 pb-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-secondary text-foreground">
            <Calculator className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h1 className="text-sm font-bold tracking-tight text-foreground">
              Can I Afford This? &amp; EMI Simulator
            </h1>
            <p className="text-[11px] text-muted-foreground">
              Test any purchase or EMI against your real safe-spend &amp; 10% savings.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-secondary p-1">
          <button
            type="button"
            onClick={() => setMode("one_time")}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all",
              mode === "one_time"
                ? "bg-[#0E3B2E] text-white shadow-sm dark:bg-white dark:text-black"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>One-Time Buy</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("emi")}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all",
              mode === "emi"
                ? "bg-[#0E3B2E] text-white shadow-sm dark:bg-white dark:text-black"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <CreditCard className="h-3.5 w-3.5" />
            <span>Monthly EMI</span>
          </button>
        </div>
      </div>

      {/* Input Controls Card */}
      <div className="solid-surface space-y-3.5 rounded-3xl p-4">
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <label className="text-xs font-medium text-foreground">
              What are you planning to buy?
            </label>
            <span className="text-[11px] text-muted-foreground">Optional</span>
          </div>
          <Input
            value={itemName}
            onChange={(e) => setItemName(e.target.value)}
            placeholder={
              mode === "one_time"
                ? "e.g. Headphones, Shoes, Weekend Trip"
                : "e.g. Phone, Laptop, Two-Wheeler"
            }
          />
        </div>

        {mode === "one_time" ? (
          <>
            <div className="space-y-2">
              <div className="flex items-baseline justify-between">
                <label className="text-xs font-medium text-foreground">
                  Purchase Price ({sym})
                </label>
                <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                  {formatCurrency(oneTimeVal, currency)}
                </span>
              </div>
              <Input
                type="number"
                min="0"
                step="100"
                value={purchaseAmt}
                onChange={(e) => setPurchaseAmt(e.target.value)}
                className="font-mono"
              />
              <input
                type="range"
                min={0}
                max={sliderMaxOneTime}
                step={250}
                value={Math.min(oneTimeVal, sliderMaxOneTime)}
                onChange={(e) => setPurchaseAmt(e.target.value)}
                aria-label="Purchase amount slider"
                className="h-2 w-full cursor-pointer accent-[#0E3B2E] dark:accent-white"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PURCHASE_PRESETS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setPurchaseAmt(String(amt))}
                  className={cn(
                    "rounded-[10px] border px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors",
                    oneTimeVal === amt
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-secondary/45 text-muted-foreground hover:text-foreground",
                  )}
                >
                  {sym}
                  {amt.toLocaleString("en-IN")}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Total Price ({sym})
                </label>
                <Input
                  type="number"
                  min="0"
                  step="500"
                  value={emiTotalPrice}
                  onChange={(e) => setEmiTotalPrice(e.target.value)}
                  className="font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Down Payment ({sym})
                </label>
                <Input
                  type="number"
                  min="0"
                  step="500"
                  value={downPayment}
                  onChange={(e) => setDownPayment(e.target.value)}
                  className="font-mono"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">
                EMI Tenure (Months)
              </label>
              <div className="grid grid-cols-6 gap-1.5">
                {TENURE_OPTIONS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTenureMonths(m)}
                    className={cn(
                      "rounded-[10px] border py-1.5 font-mono text-[11px] font-semibold transition-colors",
                      tenureMonths === m
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-secondary/45 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {m}m
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between">
                <label className="text-xs font-medium text-foreground">
                  Interest Rate (% per year)
                </label>
                <span className="text-[11px] text-muted-foreground">
                  0% for No-Cost EMI
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5 pb-1">
                {RATE_PRESETS.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    onClick={() => setAnnualRate(r.value)}
                    className={cn(
                      "rounded-[10px] border py-1.5 text-[11px] font-medium transition-colors",
                      annualRate === r.value
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-secondary/45 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div className="space-y-1">
                  <label className="block text-[10px] font-medium text-muted-foreground">
                    Custom Rate (% p.a.)
                  </label>
                  <Input
                    type="number"
                    min="0"
                    max="60"
                    step="0.5"
                    value={annualRate}
                    onChange={(e) => setAnnualRate(e.target.value)}
                    placeholder="Custom % p.a."
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[10px] font-medium text-muted-foreground">
                    Monthly Due Day (1–31)
                  </label>
                  <Input
                    type="number"
                    min="1"
                    max="31"
                    value={emiDueDay}
                    onChange={(e) => setEmiDueDay(e.target.value)}
                    placeholder="EMI Day (1-31)"
                    aria-label="Monthly EMI due day"
                    className="font-mono"
                  />
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Live Verdict & Before/After Impact Card */}
      <div className="solid-surface space-y-3 rounded-3xl p-4">
        <div className="flex items-start gap-2.5">
          <span
            className={cn(
              "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl",
              activeStatus === "safe"
                ? "bg-[#E6EFE9] text-[#0E3B2E] dark:bg-neutral-800 dark:text-white"
                : activeStatus === "tight"
                  ? "bg-amber-100 text-amber-800 dark:bg-neutral-800 dark:text-white"
                  : "bg-red-100 text-red-700 dark:bg-neutral-800 dark:text-white",
            )}
          >
            {activeStatus === "safe" ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : activeStatus === "tight" ? (
              <AlertTriangle className="h-4 w-4" />
            ) : (
              <ShieldAlert className="h-4 w-4" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-foreground">
                {activeStatus === "safe"
                  ? mode === "one_time"
                    ? "Safe to Buy Within Your Buffer"
                    : "EMI Fits Your Monthly Cashflow"
                  : activeStatus === "tight"
                    ? mode === "one_time"
                      ? "Affordable, But Tight Until Payday"
                      : "High Monthly Commitment Load"
                    : mode === "one_time"
                      ? "Not Recommended — Dips Into Bills/Savings"
                      : "Risky — Squeezes Bills or 10% Savings"}
              </p>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
              {mode === "one_time" ? (
                discretionaryAfterBuy >= 0 ? (
                  <>
                    Your daily safe spend drops by{" "}
                    <strong className="font-semibold text-foreground">
                      {formatCurrency(dailyDropOneTime, currency)}/day
                    </strong>{" "}
                    for the next {daysLeft} days. Upcoming bills &amp; savings stay protected.
                  </>
                ) : (
                  <>
                    Exceeds your free buffer by{" "}
                    <strong className="font-semibold text-foreground">
                      {formatCurrency(Math.abs(discretionaryAfterBuy), currency)}
                    </strong>
                    , putting reserved bills ({formatCurrency(lockedTotal, currency)}) at risk.
                  </>
                )
              ) : (
                <>
                  Costs{" "}
                  <strong className="font-semibold text-foreground">
                    {formatCurrency(monthlyEmi, currency)}/mo
                  </strong>{" "}
                  for {tenureMonths} months
                  {totalInterest > 0
                    ? ` (includes ${formatCurrency(totalInterest, currency)} interest)`
                    : " (₹0 interest)"}
                  , trimming ~{formatCurrency(monthlyDailyReduction, currency)}/day from monthly spending room.
                </>
              )}
            </p>
          </div>
        </div>

        {/* 2x2 Bento Impact Grid */}
        {mode === "one_time" ? (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div className="rounded-2xl border border-border bg-secondary/35 p-3">
              <p className="text-[11px] text-muted-foreground">
                Daily Safe Spend
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-bold tabular-nums text-foreground">
                {formatCurrency(dailySafeAfterBuy, currency)}/d
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                Now: {formatCurrency(dailySafeNow, currency)}/d
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-secondary/35 p-3">
              <p className="text-[11px] text-muted-foreground">
                Free Buffer Left
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-bold tabular-nums text-foreground">
                {formatCurrency(discretionaryAfterBuy, currency)}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                Now: {formatCurrency(discretionaryNow, currency)}
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-secondary/35 p-3">
              <p className="text-[11px] text-muted-foreground">
                Bills &amp; Savings
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                {formatCurrency(lockedTotal, currency)}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {discretionaryAfterBuy >= 0 ? "100% untouched" : "Shortfall risk"}
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-secondary/35 p-3">
              <p className="text-[11px] text-muted-foreground">
                Spend Pace Cost
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                {dailySafeNow > 0 ? `${daysEquivalent} days` : "—"}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                Of current daily budget
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div className="rounded-2xl border border-primary/35 bg-primary/10 p-3">
              <p className="text-[11px] text-muted-foreground">Monthly EMI</p>
              <p className="mt-0.5 truncate font-mono text-sm font-bold tabular-nums text-foreground">
                {formatCurrency(monthlyEmi, currency)}/mo
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                For {tenureMonths} months
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-secondary/35 p-3">
              <p className="text-[11px] text-muted-foreground">
                Extra Interest
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-bold tabular-nums text-foreground">
                {formatCurrency(totalInterest, currency)}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                Total: {formatCurrency(totalEmiOutflow, currency)}
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-secondary/35 p-3">
              <p className="text-[11px] text-muted-foreground">
                New Fixed Bills/Mo
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                {formatCurrency(newMonthlyFixedTotal, currency)}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {monthlyIncomeBasis > 0
                  ? `${Math.round((newMonthlyFixedTotal / monthlyIncomeBasis) * 100)}% of monthly income`
                  : "Existing + new EMI"}
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-secondary/35 p-3">
              <p className="text-[11px] text-muted-foreground">
                10% Savings Rule
              </p>
              <p className="mt-0.5 truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                {freeAfterFixedAndSavings >= 0 ? "Protected" : "At Risk"}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {tenPctSavingsRule > 0
                  ? `${formatCurrency(tenPctSavingsRule, currency)}/mo target`
                  : "Add salary to check %"}
              </p>
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div className="grid grid-cols-2 gap-2 pt-1.5">
          <Button
            type="button"
            variant="outline"
            className="h-10 gap-1.5 rounded-[12px] text-xs"
            onClick={handleAskAi}
          >
            <Bot className="h-3.5 w-3.5" />
            <span>Ask AI Advice</span>
          </Button>

          {mode === "one_time" ? (
            <Button
              type="button"
              disabled={busy || oneTimeVal <= 0}
              className="h-10 gap-1.5 rounded-[12px] text-xs"
              onClick={() => void handleLogOneTimePurchase()}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>{busy ? "Saving..." : "Log Purchase"}</span>
            </Button>
          ) : (
            <Button
              type="button"
              disabled={busy || monthlyEmi <= 0}
              className="h-10 gap-1.5 rounded-[12px] text-xs"
              onClick={() => void handleSaveEmiCommitment()}
            >
              <CalendarPlus className="h-3.5 w-3.5" />
              <span>{busy ? "Saving..." : "Save EMI Bill"}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
