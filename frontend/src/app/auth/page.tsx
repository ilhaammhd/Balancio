"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock, LogOut, ShieldCheck } from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { AppShell } from "@/components/layout/app-shell";
import { Badge } from "@/components/ui/badge";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  createBrowserSupabaseClient,
  isSupabasePublicConfigured,
} from "@/lib/supabase/client";

export default function AuthPage() {
  const router = useRouter();
  const { setOnboardingOpen, notifyDataMutated } = useFinance();
  const supabaseReady = isSupabasePublicConfigured();

  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [signedInEmail, setSignedInEmail] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<"signin" | "signup">("signin");
  const [message, setMessage] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    const client = createBrowserSupabaseClient();
    if (!client) return;
    void client.auth.getUser().then(({ data }) => {
      setSignedInEmail(data.user?.email ?? null);
    });
  }, []);

  async function handleSignOut() {
    const client = createBrowserSupabaseClient();
    if (!client) return;
    setBusy(true);
    try {
      await client.auth.signOut();
      setSignedInEmail(null);
      setMessage("Signed out.");
      notifyDataMutated();
    } finally {
      setBusy(false);
    }
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    const client = createBrowserSupabaseClient();
    if (!client) return;
    setBusy(true);
    setError(null);
    setMessage(null);

    try {
      if (mode === "signin") {
        const { data, error: err } = await client.auth.signInWithPassword({
          email,
          password,
        });
        if (err) throw err;
        setSignedInEmail(data.user?.email ?? email);
        setMessage("Signed in successfully.");
        notifyDataMutated();
        router.push("/");
      } else {
        const { error: err } = await client.auth.signUp({ email, password });
        if (err) throw err;
        setMessage("Account created. Check email if confirmation is enabled.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-lg space-y-6 py-4">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <BrandLogo size="sm" />
                <Badge variant={supabaseReady ? "default" : "outline"}>
                  {supabaseReady ? "Supabase Auth Active" : "Local Single-User Mode"}
                </Badge>
              </div>
              <Lock className="h-4 w-4 text-highlight" />
            </div>
            <CardTitle className="pt-2 text-lg">
              Authentication &amp; Financial Onboarding
            </CardTitle>
            <CardDescription>
              {supabaseReady
                ? "Sign in to access your private user-scoped PostgreSQL ledger."
                : "Running in private local mode because NEXT_PUBLIC_SUPABASE_* keys are not configured yet."}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {supabaseReady && signedInEmail ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background/50 p-4 text-xs">
                <div>
                  <p className="font-medium text-foreground">Signed in as</p>
                  <p className="mt-0.5 font-mono text-muted-foreground">
                    {signedInEmail}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleSignOut()}
                  className="gap-1.5"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </Button>
              </div>
            ) : supabaseReady ? (
              <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email address"
                />
                <Input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                />
                {error && <p className="text-xs text-destructive">{error}</p>}
                {message && <p className="text-xs text-primary">{message}</p>}
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline"
                    onClick={() =>
                      setMode(mode === "signin" ? "signup" : "signin")
                    }
                  >
                    {mode === "signin"
                      ? "Need an account? Sign up"
                      : "Already have an account? Sign in"}
                  </button>
                  <Button type="submit" disabled={busy}>
                    {busy
                      ? "Please wait..."
                      : mode === "signin"
                        ? "Sign In"
                        : "Create Account"}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="rounded-lg border border-border bg-background/50 p-3.5 text-xs leading-relaxed text-muted-foreground">
                <p className="flex items-center gap-2 font-medium text-foreground">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  Private Local Profile Ready
                </p>
                <p className="mt-1">
                  You can immediately use Onboarding, Transactions, Budgets,
                  Savings, Reports, and the AI Accountant locally. Add your
                  Supabase URL, Anon Key, and JWT secret to{" "}
                  <code className="font-mono text-foreground">.env</code> when
                  ready to connect cloud PostgreSQL.
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              <Button size="sm" onClick={() => setOnboardingOpen(true)}>
                Open Financial Onboarding
              </Button>
              <Link href="/">
                <Button variant="outline" size="sm">
                  Go to Overview
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
