"use client";

import * as React from "react";
import Link from "next/link";
import { Bot, Download, Lock, LogOut, RefreshCw, RotateCcw } from "lucide-react";
import { useTheme } from "next-themes";
import { useFinance } from "@/components/finance/finance-provider";
import { AppShell } from "@/components/layout/app-shell";
import { AppUpdaterCard } from "@/components/pwa/app-updater-card";
import { InstallAppCard } from "@/components/pwa/install-app-card";
import { QuantumSecurityCard } from "@/components/security/quantum-security-card";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import {
  createBrowserSupabaseClient,
  isSupabasePublicConfigured,
} from "@/lib/supabase/client";
import type { AIStatus } from "@/lib/types";

const CURRENCIES = [
  { code: "INR", symbol: "₹", label: "INR (₹) — Indian Rupee" },
  { code: "USD", symbol: "$", label: "USD ($) — US Dollar" },
  { code: "EUR", symbol: "€", label: "EUR (€) — Euro" },
  { code: "GBP", symbol: "£", label: "GBP (£) — British Pound" },
];

export default function SettingsPage() {
  const { dashboard, notifyDataMutated, setOnboardingOpen } = useFinance();
  const { theme, setTheme } = useTheme();
  const profile = dashboard?.profile;

  const [fullName, setFullName] = React.useState("");
  const [currencyCode, setCurrencyCode] = React.useState("INR");
  const [monthlyIncome, setMonthlyIncome] = React.useState("");
  const [salaryDay, setSalaryDay] = React.useState("");
  const [nextPayday, setNextPayday] = React.useState("");
  const [startingBalance, setStartingBalance] = React.useState("0.00");
  const [savingsTarget, setSavingsTarget] = React.useState("");
  const [themePref, setThemePref] = React.useState<"dark" | "light" | "system">(
    "dark",
  );
  const [aiStatus, setAiStatus] = React.useState<AIStatus | null>(null);
  const [authEmail, setAuthEmail] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [savedNotice, setSavedNotice] = React.useState<string | null>(null);
  const [updateCheckClicks, setUpdateCheckClicks] = React.useState(0);
  const supabaseReady = isSupabasePublicConfigured();

  React.useEffect(() => {
    void api.getAiStatus().then(setAiStatus).catch(() => {});
    const sb = createBrowserSupabaseClient();
    if (sb) {
      void sb.auth.getUser().then(({ data }) => {
        setAuthEmail(data.user?.email ?? null);
      });
    }
  }, []);

  async function handleSignOut() {
    const sb = createBrowserSupabaseClient();
    if (!sb) return;
    await sb.auth.signOut();
    setAuthEmail(null);
    notifyDataMutated();
  }

  React.useEffect(() => {
    if (!profile) return;
    setFullName(profile.full_name || "");
    setCurrencyCode(profile.currency_code || "INR");
    setMonthlyIncome(profile.monthly_income_expected || "");
    setSalaryDay(profile.salary_day ? String(profile.salary_day) : "");
    setNextPayday(profile.next_payday || "");
    setStartingBalance(profile.starting_balance || "0.00");
    setSavingsTarget(profile.monthly_savings_target || "");
    setThemePref(profile.theme || "dark");
  }, [profile]);

  React.useEffect(() => {
    if (theme === "dark" || theme === "light" || theme === "system") {
      setThemePref(theme);
    }
  }, [theme]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(null);
    const chosenCurrency =
      CURRENCIES.find((c) => c.code === currencyCode) || CURRENCIES[0];

    try {
      await api.updateProfile({
        full_name: fullName.trim(),
        currency_code: chosenCurrency.code,
        currency_symbol: chosenCurrency.symbol,
        monthly_income_expected: monthlyIncome || null,
        salary_day: salaryDay ? Number.parseInt(salaryDay, 10) : null,
        next_payday: nextPayday || null,
        starting_balance: startingBalance || "0.00",
        monthly_savings_target: savingsTarget || null,
        theme: themePref,
      });
      setTheme(themePref);
      notifyDataMutated();
      setSavedNotice("Settings saved and financial calculations updated.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleDemo() {
    const next = !profile?.demo_mode_enabled;
    await api.toggleDemoMode(next);
    notifyDataMutated();
  }

  async function handleResetDemo() {
    await api.resetDemoData();
    notifyDataMutated();
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Profile</h1>
            <p className="text-xs text-muted-foreground">
              Theme mode, salary schedule, currency, AI keys, and on-phone vault settings.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ThemeToggle />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-full px-3 text-xs font-medium"
              onClick={() => {
                setUpdateCheckClicks((c) => c + 1);
                document
                  .getElementById("app-update-card")
                  ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Update</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 rounded-full px-3 text-xs font-medium"
              onClick={() => setOnboardingOpen(true)}
            >
              Quick Money Setup
            </Button>
          </div>
        </div>

        <div className="space-y-4">
          <AppUpdaterCard triggerCheckCounter={updateCheckClicks} />

          <QuantumSecurityCard />

          <Card>
            <CardHeader>
              <CardTitle>Your Money &amp; Salary Setup</CardTitle>
              <CardDescription>
                Update your starting cash, monthly salary, payday, or savings goal anytime.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">
                      Your Name
                    </label>
                    <Input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Ilhaam"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">
                      Currency
                    </label>
                    <select
                      value={currencyCode}
                      onChange={(e) => setCurrencyCode(e.target.value)}
                      className="flex h-10 w-full rounded-[12px] border border-input bg-background px-3.5 text-xs shadow-sm"
                    >
                      {CURRENCIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">
                      Initial Account Balance
                    </label>
                    <Input
                      type="number"
                      step="0.01"
                      value={startingBalance}
                      onChange={(e) => setStartingBalance(e.target.value)}
                      className="font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Cash you had before logging transactions.
                    </p>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">
                      Monthly Salary / Income
                    </label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={monthlyIncome}
                      onChange={(e) => setMonthlyIncome(e.target.value)}
                      placeholder="Optional"
                      className="font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Used to size your 60/30/10 plan (10% monthly savings).
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">
                      Monthly Payday Date (1–31)
                    </label>
                    <Input
                      type="number"
                      min="1"
                      max="31"
                      value={salaryDay}
                      onChange={(e) => setSalaryDay(e.target.value)}
                      placeholder="e.g. 5"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Which day of the month you usually get paid.
                    </p>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">
                      Exact Next Payday{" "}
                      <span className="font-normal text-muted-foreground">
                        (optional)
                      </span>
                    </label>
                    <Input
                      type="date"
                      value={nextPayday}
                      onChange={(e) => setNextPayday(e.target.value)}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Leave blank to auto-calculate from your payday date.
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">
                      Monthly Savings Goal (10% Default)
                    </label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={savingsTarget}
                      onChange={(e) => setSavingsTarget(e.target.value)}
                      placeholder="Auto 10% of monthly income"
                      className="font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Leave blank to save 10% of your monthly income automatically.
                    </p>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">
                      App Theme
                    </label>
                    <select
                      value={themePref}
                      onChange={(e) => {
                        const next = e.target.value as
                          | "dark"
                          | "light"
                          | "system";
                        setThemePref(next);
                        setTheme(next);
                        void api.updateProfile({ theme: next }).catch(() => {});
                      }}
                      className="flex h-10 w-full rounded-[12px] border border-input bg-background px-3.5 text-xs shadow-sm"
                    >
                      <option value="dark">Dark (Black &amp; White)</option>
                      <option value="light">Light</option>
                      <option value="system">System</option>
                    </select>
                  </div>
                </div>

                {savedNotice && (
                  <p className="rounded-xl border border-primary/40 bg-primary/15 px-3 py-2 text-xs text-primary">
                    {savedNotice}
                  </p>
                )}

                <Button type="submit" disabled={saving} className="w-full rounded-[12px]">
                  {saving ? "Saving..." : "Save Settings"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="space-y-4">
            {/* On-Phone Vault, AI Keys & Backup */}
            <InstallAppCard
              onKeysUpdated={() => {
                void api.getAiStatus().then(setAiStatus).catch(() => {});
              }}
            />

            {/* AI Configuration */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Bot className="h-4 w-4 text-foreground" />
                  <span>AI Accountant Configuration</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <Badge
                    variant={aiStatus?.llm_configured ? "default" : "outline"}
                  >
                    {aiStatus?.llm_configured
                      ? "LLM Connected"
                      : "Deterministic Fallback"}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Provider / Model</span>
                  <span className="font-mono">
                    {aiStatus
                      ? `${aiStatus.provider} / ${aiStatus.model}`
                      : "—"}
                  </span>
                </div>
                {aiStatus && (aiStatus.total_keys ?? 0) > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Failover Key Pool</span>
                    <span className="font-mono text-primary">
                      {aiStatus.active_keys ?? aiStatus.total_keys} / {aiStatus.total_keys} healthy
                    </span>
                  </div>
                )}
                <p className="rounded-md border border-border bg-background/50 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
                  {aiStatus?.message ||
                    "Configure comma-separated GEMINI_API_KEYS in backend .env for automatic multi-key failover. API keys stay strictly on the server."}
                </p>
              </CardContent>
            </Card>

            {/* Demo Mode & Data Export */}
            <Card>
              <CardHeader>
                <CardTitle>Demo Mode &amp; Data Export</CardTitle>
                <CardDescription>
                  Demo records are isolated from your real ledger via is_demo.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant={
                      profile?.demo_mode_enabled ? "destructive" : "outline"
                    }
                    size="sm"
                    onClick={() => void handleToggleDemo()}
                  >
                    {profile?.demo_mode_enabled
                      ? "Disable Demo Mode"
                      : "Enable Demo Mode (Sample INR)"}
                  </Button>
                  {profile?.demo_mode_enabled && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => void handleResetDemo()}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset Demo
                    </Button>
                  )}
                </div>

                <div className="border-t border-border pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => void api.downloadCsv()}
                  >
                    <Download className="h-3.5 w-3.5 text-highlight" />
                    Download Complete Ledger CSV
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Account & Authentication */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Lock className="h-4 w-4 text-highlight" />
                  <span>Account &amp; Authentication</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Mode</span>
                  <Badge variant={supabaseReady ? "default" : "outline"}>
                    {supabaseReady ? "Supabase Cloud Auth" : "Private Local Mode"}
                  </Badge>
                </div>
                {supabaseReady && authEmail && (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Signed In</span>
                    <span className="font-mono">{authEmail}</span>
                  </div>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  {supabaseReady && authEmail ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => void handleSignOut()}
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign Out
                    </Button>
                  ) : (
                    <Link href="/auth">
                      <Button variant="outline" size="sm">
                        {supabaseReady ? "Sign In / Create Account" : "Auth & Local Status"}
                      </Button>
                    </Link>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
