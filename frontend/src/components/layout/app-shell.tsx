"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  Download,
  Home,
  LayoutDashboard,
  Menu,
  Plus,
  Scale,
  Search,
  Settings,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { AIPanel } from "@/components/ai/ai-panel";
import { useFinance } from "@/components/finance/finance-provider";
import { OnboardingModal } from "@/components/finance/onboarding-modal";
import { TransactionModal } from "@/components/finance/transaction-modal";
import { usePwa } from "@/components/pwa/pwa-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

const DESKTOP_NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/", icon: LayoutDashboard },
  { label: "Transactions", href: "/transactions", icon: ArrowLeftRight },
  { label: "Income", href: "/income", icon: ArrowDownLeft },
  { label: "Expenses", href: "/expenses", icon: ArrowUpRight },
  { label: "Analytics", href: "/analytics", icon: BarChart3 },
  { label: "AI Accountant", href: "/ai", icon: Bot },
  { label: "Settings", href: "/settings", icon: Settings },
];

interface AppShellProps {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    dashboard,
    error,
    aiOpen,
    setAiOpen,
    askAccountant,
    txModalOpen,
    setTxModalOpen,
    txDefaultType,
    openTxModal,
    onboardingOpen,
    setOnboardingOpen,
    toastMessage,
    notifyDataMutated,
  } = useFinance();

  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [togglingDemo, setTogglingDemo] = React.useState(false);
  const { canInstallNative, promptInstall } = usePwa();

  React.useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    const looksLikeQuestion =
      q.includes("?") ||
      /^(how|can|will|where|what|record|add|should|am i)/i.test(q);
    if (looksLikeQuestion) {
      askAccountant(q);
      setSearchQuery("");
    } else {
      router.push(`/transactions?search=${encodeURIComponent(q)}`);
    }
  }

  async function handleExitDemo() {
    setTogglingDemo(true);
    try {
      await api.toggleDemoMode(false);
      notifyDataMutated();
    } finally {
      setTogglingDemo(false);
    }
  }

  const profile = dashboard?.profile;
  const isDemo = Boolean(profile?.demo_mode_enabled);
  const displayName = profile?.full_name?.trim() || "Personal Profile";
  const userInitial = (profile?.full_name?.trim()?.[0] || "B").toUpperCase();

  const sidebarBody = (
    <div className="flex h-full flex-col justify-between bg-card/85 backdrop-blur-xl dark:bg-black/95">
      <div>
        {/* Balancio Brand Mark & Wordmark */}
        <div className="flex h-16 items-center gap-3 border-b border-border px-5">
          <div className="liquid-glass-pill flex h-9 w-9 items-center justify-center rounded-xl text-highlight">
            <Scale className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold tracking-tight text-foreground">
              Balancio
            </p>
            <p className="truncate text-[11px] font-medium text-primary">
              Personal AI Accountant
            </p>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1 px-3 py-4" aria-label="Primary navigation">
          {DESKTOP_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-150",
                  isActive
                    ? "liquid-glass-pill text-foreground"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0 transition-colors",
                    isActive ? "text-highlight" : "text-muted-foreground",
                  )}
                />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Secondary Shortcuts */}
        <div className="mx-3 mt-2 border-t border-border pt-3">
          <p className="px-3 pb-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Planning
          </p>
          <div className="space-y-0.5">
            <Link
              href="/budgets"
              className={cn(
                "block rounded-lg px-3 py-1.5 text-xs transition-colors",
                pathname.startsWith("/budgets")
                  ? "bg-muted text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Budget &amp; Invest
            </Link>
            <Link
              href="/savings"
              className={cn(
                "block rounded-lg px-3 py-1.5 text-xs transition-colors",
                pathname.startsWith("/savings")
                  ? "bg-muted text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Savings Goals
            </Link>
            <Link
              href="/finances"
              className={cn(
                "block rounded-lg px-3 py-1.5 text-xs transition-colors",
                pathname.startsWith("/finances")
                  ? "bg-muted text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Safe-Spend Audit
            </Link>
          </div>
        </div>
      </div>

      {/* Bottom Tagline Card */}
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between lg:hidden">
          <span className="text-xs text-muted-foreground">Appearance</span>
          <ThemeToggle />
        </div>
        <div className="liquid-glass rounded-2xl p-3.5">
          <div className="flex items-center gap-2 text-highlight">
            <Scale className="h-3.5 w-3.5" />
            <span className="text-[10px] font-semibold uppercase tracking-wider">
              Payday Guard
            </span>
          </div>
          <p className="mt-1.5 text-xs font-medium leading-snug text-foreground">
            Clarity before payday.
            <br />
            <span className="text-muted-foreground">Calm, exact accounting.</span>
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-background text-foreground">
      {/* Zone 1: Left Sidebar (Desktop lg+) */}
      <aside className="hidden w-60 shrink-0 border-r border-border lg:block">
        {sidebarBody}
      </aside>

      {/* Mobile Full Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-black/45 backdrop-blur-md dark:bg-black/80"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 w-64 border-r border-border bg-card pt-[env(safe-area-inset-top)] shadow-2xl dark:bg-neutral-950">
            <div className="absolute right-3 top-4 mt-[env(safe-area-inset-top)]">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {sidebarBody}
          </aside>
        </div>
      )}

      {/* Center Wrapper: Top Bar + Main Workspace + Right AI Panel */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Mobile Header (< lg) */}
        <header className="flex min-h-14 shrink-0 items-center justify-between border-b border-border bg-background/90 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-xl lg:hidden">
          <div className="flex items-center gap-2.5">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 -ml-1 text-muted-foreground"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </Button>
            <div className="flex items-center gap-2">
              <div className="liquid-glass-pill flex h-7 w-7 items-center justify-center rounded-lg text-highlight">
                <Scale className="h-3.5 w-3.5" />
              </div>
              <div className="leading-tight">
                <p className="text-sm font-semibold tracking-tight text-foreground">
                  Balancio
                </p>
                <p className="text-[10px] text-primary">AI Accountant</p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canInstallNative && (
              <button
                type="button"
                onClick={() => void promptInstall()}
                className="liquid-glass-pill flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold text-foreground"
              >
                <Download className="h-3 w-3" />
                <span>Install</span>
              </button>
            )}
            {isDemo && (
              <button
                type="button"
                disabled={togglingDemo}
                onClick={() => void handleExitDemo()}
                className="rounded-full border border-highlight/40 bg-highlight/15 px-2.5 py-0.5 text-[10px] font-medium text-highlight"
              >
                Demo &bull; Exit
              </button>
            )}
            <Link
              href="/settings"
              aria-label="Profile and Settings"
              className="liquid-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold text-foreground"
            >
              {userInitial}
            </Link>
          </div>
        </header>

        {/* Desktop Top Header Bar (lg+) */}
        <header className="hidden h-16 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/85 px-6 backdrop-blur-xl lg:flex">
          <form
            onSubmit={handleSearchSubmit}
            className="relative max-w-xl flex-1"
          >
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder='Search transactions, ask Balancio... (e.g. "How much did I spend today?")'
              className="liquid-glass h-9 w-full rounded-xl pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
            />
          </form>

          <div className="flex items-center gap-2">
            {isDemo && (
              <div className="flex items-center gap-1.5 rounded-full border border-highlight/35 bg-highlight/15 px-3 py-1 text-[11px] font-medium text-highlight">
                <span>Demo Mode</span>
                <button
                  type="button"
                  disabled={togglingDemo}
                  onClick={() => void handleExitDemo()}
                  className="underline hover:opacity-80"
                >
                  Exit
                </button>
              </div>
            )}

            <ThemeToggle />

            {canInstallNative && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 px-3 text-xs"
                onClick={() => void promptInstall()}
              >
                <Download className="h-3.5 w-3.5 text-highlight" />
                <span>Install App</span>
              </Button>
            )}

            {pathname !== "/ai" && (
              <Button
                variant={aiOpen ? "glass" : "outline"}
                size="sm"
                className="h-8 gap-1.5 px-3 text-xs"
                onClick={() => setAiOpen(!aiOpen)}
              >
                <Sparkles className="h-3.5 w-3.5 text-highlight" />
                <span>AI Accountant</span>
              </Button>
            )}

            <Link
              href="/settings"
              className="liquid-glass-pill flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-medium text-foreground transition-all hover:border-foreground/25"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/20 text-primary">
                <User className="h-3 w-3" />
              </span>
              <span className="max-w-[120px] truncate">{displayName}</span>
            </Link>
          </div>
        </header>

        {/* Explicit Demo Mode Banner */}
        {isDemo && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-highlight/25 bg-highlight/10 px-4 py-1.5 text-[11px] text-highlight sm:px-6">
            <span>
              <strong>DEMO MODE:</strong> Sample INR data active. Your real ledger is untouched.
            </span>
            <Badge variant="warning" className="text-[10px]">
              Sample Data Only
            </Badge>
          </div>
        )}

        {/* Body: Main Workspace + Docked Right AI Panel */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main className="min-w-0 flex-1 overflow-y-auto p-4 pb-28 sm:p-6 lg:pb-6">
            <div className="mx-auto max-w-6xl space-y-4">
              {error &&
                pathname !== "/auth" &&
                /authentication required|session expired|invalid authentication/i.test(
                  error,
                ) && (
                  <div className="liquid-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 text-xs">
                    <div>
                      <p className="font-semibold text-foreground">
                        Sign in required
                      </p>
                      <p className="text-muted-foreground">
                        Your cloud ledger requires an active Supabase session.
                      </p>
                    </div>
                    <Link href="/auth">
                      <Button size="sm">Sign In</Button>
                    </Link>
                  </div>
                )}
              {children}
            </div>
          </main>

          {/* Zone 3: Integrated AI Accountant Panel (Single instance: docked xl+, slide-over <xl, hidden on /ai) */}
          {aiOpen && pathname !== "/ai" && (
            <>
              <div
                className="fixed inset-0 z-40 bg-black/45 backdrop-blur-md dark:bg-black/80 xl:hidden"
                onClick={() => setAiOpen(false)}
                aria-hidden="true"
              />
              <aside className="liquid-glass fixed inset-y-0 right-0 z-50 w-full max-w-sm border-l border-border shadow-2xl xl:static xl:z-auto xl:w-[360px] xl:max-w-none xl:shrink-0 xl:shadow-none">
                <AIPanel onClose={() => setAiOpen(false)} />
              </aside>
            </>
          )}
        </div>
      </div>

      {/* Mobile Floating Translucent Bottom Navigation (< lg) */}
      <div className="pointer-events-none fixed inset-x-0 bottom-3 z-30 px-4 pb-[env(safe-area-inset-bottom)] lg:hidden">
        <nav
          aria-label="Mobile bottom navigation"
          className="liquid-glass-pill pointer-events-auto mx-auto grid h-16 max-w-md grid-cols-5 items-center rounded-2xl px-2"
        >
          <Link
            href="/"
            className={cn(
              "flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors",
              pathname === "/"
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Home
              className={cn(
                "h-4 w-4",
                pathname === "/" ? "text-primary" : "",
              )}
            />
            <span>Home</span>
          </Link>

          <Link
            href="/analytics"
            className={cn(
              "flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors",
              pathname.startsWith("/analytics") || pathname.startsWith("/reports")
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <BarChart3
              className={cn(
                "h-4 w-4",
                pathname.startsWith("/analytics") ? "text-primary" : "",
              )}
            />
            <span>Analytics</span>
          </Link>

          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => openTxModal("expense")}
              aria-label="Add Transaction"
              className="-mt-6 flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/40 bg-primary text-primary-foreground shadow-xl transition-transform active:scale-95"
            >
              <Plus className="h-5 w-5 stroke-[2.5]" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setAiOpen(true)}
            className={cn(
              "flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors",
              aiOpen
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Bot className={cn("h-4 w-4", aiOpen ? "text-primary" : "")} />
            <span>AI Accountant</span>
          </button>

          <Link
            href="/settings"
            className={cn(
              "flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors",
              pathname.startsWith("/settings")
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <User
              className={cn(
                "h-4 w-4",
                pathname.startsWith("/settings") ? "text-primary" : "",
              )}
            />
            <span>Profile</span>
          </Link>
        </nav>
      </div>

      {/* Confirmation Toast */}
      {toastMessage && (
        <div
          role="status"
          className="liquid-glass-pill fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full px-4 py-2 text-xs font-medium text-foreground shadow-xl lg:bottom-6"
        >
          {toastMessage}
        </div>
      )}

      {/* Global Modals */}
      <TransactionModal
        open={txModalOpen}
        onOpenChange={setTxModalOpen}
        defaultType={txDefaultType}
      />
      <OnboardingModal open={onboardingOpen} onOpenChange={setOnboardingOpen} />
    </div>
  );
}
