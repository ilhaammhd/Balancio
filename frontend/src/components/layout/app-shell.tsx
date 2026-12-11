"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  Calculator,
  LayoutDashboard,
  Menu,
  PiggyBank,
  Scale,
  Search,
  Settings,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { AIPanel } from "@/components/ai/ai-panel";
import { useFinance } from "@/components/finance/finance-provider";
import { OnboardingModal } from "@/components/finance/onboarding-modal";
import { TransactionModal } from "@/components/finance/transaction-modal";
import { CurvedBottomNav } from "@/components/layout/curved-bottom-nav";
import { AppLockGate } from "@/components/security/app-lock-gate";
import { Badge } from "@/components/ui/badge";
import { BrandLogo } from "@/components/ui/brand-logo";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

const APP_DRAWER_ITEMS: NavItem[] = [
  { label: "Home", href: "/", icon: LayoutDashboard },
  { label: "Wallets & Credit Cards", href: "/wallets", icon: Wallet },
  { label: "Transactions", href: "/transactions", icon: ArrowLeftRight },
  { label: "Lend, Borrow & Split", href: "/splits", icon: Users },
  { label: "Can I Afford This? (EMI)", href: "/simulator", icon: Calculator },
  { label: "Spend & Invest Plan", href: "/budgets", icon: SlidersHorizontal },
  { label: "Income & Salary", href: "/income", icon: ArrowDownLeft },
  { label: "Bills & Expenses", href: "/expenses", icon: ArrowUpRight },
  { label: "Savings Goals", href: "/savings", icon: PiggyBank },
  { label: "Safe-Spend Audit", href: "/finances", icon: Scale },
  { label: "Analytics", href: "/analytics", icon: BarChart3 },
  { label: "AI Accountant", href: "/ai", icon: Bot },
  { label: "Settings & Backup", href: "/settings", icon: Settings },
];

const PAGE_TITLES: Record<string, string> = {
  "/wallets": "Wallets & Cards",
  "/transactions": "Transactions",
  "/splits": "Lend & Split",
  "/simulator": "Affordability & EMI",
  "/budgets": "Spend & Invest",
  "/income": "Income & Salary",
  "/expenses": "Bills & Expenses",
  "/savings": "Savings Goals",
  "/finances": "Safe-Spend Audit",
  "/ai": "Balancio AI",
  "/settings": "Profile",
  "/auth": "Vault & Account",
};

const ShellDrawerContext = React.createContext<{
  openDrawer: () => void;
  toggleSearch: () => void;
}>({
  openDrawer: () => {},
  toggleSearch: () => {},
});

export function useMobileShell() {
  return React.useContext(ShellDrawerContext);
}

/** True when a persistent AppShell is already mounted higher in the tree. */
const ShellMountedContext = React.createContext(false);

/** Routes that render without the mobile app frame. */
const SHELL_EXCLUDED_PREFIXES = ["/auth/callback", "/offline"];

/**
 * Mounted once in the root layout so the phone frame, bottom nav, modals and
 * drawer persist across navigations instead of remounting on every tab tap.
 */
export function PersistentShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (SHELL_EXCLUDED_PREFIXES.some((p) => pathname.startsWith(p))) {
    return <>{children}</>;
  }
  return <AppShellFrame>{children}</AppShellFrame>;
}

interface AppShellProps {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
}

/**
 * Pages still wrap themselves in <AppShell>; when the persistent shell is
 * already mounted this is a zero-cost passthrough.
 */
export function AppShell({ children }: AppShellProps) {
  const alreadyMounted = React.useContext(ShellMountedContext);
  if (alreadyMounted) return <>{children}</>;
  return <AppShellFrame>{children}</AppShellFrame>;
}

function AppShellFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    dashboard,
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
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [togglingDemo, setTogglingDemo] = React.useState(false);

  React.useEffect(() => {
    setMobileNavOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  // Escape closes the navigation drawer / search bar.
  React.useEffect(() => {
    if (!mobileNavOpen && !searchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileNavOpen(false);
        setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen, searchOpen]);

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    const looksLikeQuestion =
      q.includes("?") ||
      /^(how|can|will|where|what|record|add|should|am i|recommend|invest)/i.test(
        q,
      );
    setSearchOpen(false);
    setSearchQuery("");
    if (looksLikeQuestion) {
      askAccountant(q);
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
  const isFullHeightPage = pathname.startsWith("/ai");
  const isCustomHeaderPage =
    pathname === "/" ||
    pathname.startsWith("/analytics") ||
    pathname.startsWith("/reports") ||
    isFullHeightPage;

  const resolvedTitle =
    Object.entries(PAGE_TITLES).find(([prefix]) =>
      pathname.startsWith(prefix),
    )?.[1] || "Balancio";

  const drawerCtx = React.useMemo(
    () => ({
      openDrawer: () => setMobileNavOpen(true),
      toggleSearch: () => setSearchOpen((v) => !v),
    }),
    [],
  );

  return (
    <ShellMountedContext.Provider value={true}>
    <ShellDrawerContext.Provider value={drawerCtx}>
      {/* Outer Studio Wrapper: Full-bleed on mobile phones (< sm), realistic centered Android Phone Simulator on Mac/Desktop (sm+) */}
      <div className="flex h-[100dvh] w-full items-center justify-center overflow-hidden bg-[#E7ECE5] dark:bg-[#000000] sm:p-4">
        <div className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground sm:h-[852px] sm:max-h-[94dvh] sm:w-[404px] sm:rounded-[44px] sm:border-[10px] sm:border-[#18221E] sm:shadow-[0_30px_80px_-15px_rgba(11,48,36,0.32)] dark:sm:border-[#242424] dark:sm:shadow-[0_30px_80px_-15px_rgba(0,0,0,0.95)]">
          {/* Simulated Phone Dynamic Island / Notch Pill (Visible only on Desktop Simulator sm+) */}
          <div className="hidden shrink-0 items-center justify-between bg-background px-6 pb-1 pt-2.5 text-[11px] font-semibold text-foreground sm:flex">
            <span className="tabular-nums">9:41</span>
            <div className="h-5 w-24 rounded-full bg-[#0D1512] dark:bg-[#1C1C1C]" />
            <div className="flex items-center gap-1.5 text-[10px]">
              <span>5G</span>
              <span className="inline-block h-2.5 w-5 rounded-[3px] border border-foreground/60 p-[1px]">
                <span className="block h-full w-full rounded-[1px] bg-foreground" />
              </span>
            </div>
          </div>

          {/* Subpage Mobile App Bar (Home & Analytics render their own bespoke headers matching the design) */}
          {!isCustomHeaderPage && (
            <header className="flex h-13 shrink-0 items-center justify-between px-4 pt-[max(0.35rem,env(safe-area-inset-top))]">
              <div className="flex items-center gap-2">
                <Link
                  href="/"
                  aria-label="Back to Home"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-foreground transition-colors hover:bg-secondary/80"
                >
                  <ArrowLeft className="h-4 w-4" />
                </Link>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label="Open navigation"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-foreground transition-colors hover:bg-secondary/80"
                >
                  <Menu className="h-4 w-4" />
                </button>
              </div>

              <p className="text-sm font-semibold tracking-tight text-foreground">
                {resolvedTitle}
              </p>

              <div className="w-[76px]" />
            </header>
          )}

          {/* Quick Search / Ask AI Bar (slides down when Search icon tapped) */}
          {searchOpen && (
            <div className="shrink-0 border-b border-border bg-card px-4 py-2.5">
              <form onSubmit={handleSearchSubmit} className="relative flex items-center gap-2">
                <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  type="text"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder='Search ledger or ask AI (e.g. "Can I spend ₹2000?")'
                  className="h-9 w-full rounded-full border border-border bg-secondary/70 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button
                  type="button"
                  onClick={() => setSearchOpen(false)}
                  className="rounded-full p-1.5 text-muted-foreground hover:text-foreground"
                  aria-label="Close search"
                >
                  <X className="h-4 w-4" />
                </button>
              </form>
            </div>
          )}

          {/* Compact Demo Banner */}
          {isDemo && (
            <div className="mx-4 mt-1.5 flex shrink-0 items-center justify-between rounded-full bg-[#E6EFE9] px-3 py-1 text-[11px] text-[#0E3B2E] dark:border dark:border-white/15 dark:bg-[#161616] dark:text-white">
              <span className="font-medium">
                <strong>DEMO MODE</strong> &bull; Sample INR data
              </span>
              <button
                type="button"
                disabled={togglingDemo}
                onClick={() => void handleExitDemo()}
                aria-label="Exit demo mode"
                className="font-semibold underline hover:opacity-80"
              >
                Exit
              </button>
            </div>
          )}

          {/* Scrollable Mobile Screen Content */}
          <main
            className={cn(
              "min-h-0 flex-1",
              isFullHeightPage
                ? "flex flex-col overflow-hidden px-3 pb-[92px] pt-2"
                : "overflow-y-auto px-4 pb-28 pt-2",
            )}
          >
            <div
              className={cn(
                "mx-auto w-full",
                isFullHeightPage ? "flex min-h-0 flex-1 flex-col" : "space-y-4",
              )}
            >
              {children}
            </div>
          </main>

          {/* Slide-Over Full App Menu Drawer (inside phone frame) */}
          {mobileNavOpen && (
            <div className="absolute inset-0 z-40">
              <div
                className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
                onClick={() => setMobileNavOpen(false)}
                aria-hidden="true"
              />
              <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[82%] flex-col justify-between border-r border-border bg-card p-4 pt-[max(1rem,env(safe-area-inset-top))] shadow-2xl">
                <div className="space-y-4 overflow-y-auto">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <div className="flex items-center gap-2.5">
                      <BrandLogo size="sm" />
                      <div>
                        <p className="text-sm font-semibold tracking-tight text-foreground">
                          Balancio
                        </p>
                        <p className="text-[10px] font-medium text-muted-foreground">
                          On-Phone AI Accountant
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setMobileNavOpen(false)}
                        aria-label="Close navigation"
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-foreground"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <nav className="space-y-1" aria-label="Primary navigation">
                    {APP_DRAWER_ITEMS.map((item) => {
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
                            "flex items-center gap-3 rounded-2xl px-3 py-2.5 text-xs font-medium transition-colors",
                            isActive
                              ? "bg-[#0E3B2E] text-white dark:bg-white dark:text-black"
                              : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                          )}
                        >
                          <Icon
                            className={cn(
                              "h-4 w-4 shrink-0",
                              isActive
                                ? "text-emerald-300 dark:text-black"
                                : "text-muted-foreground",
                            )}
                          />
                          <span className="truncate">{item.label}</span>
                        </Link>
                      );
                    })}
                  </nav>
                </div>

                <div className="rounded-2xl bg-[#EBF2EC] p-3 text-[11px] text-[#0E3B2E] dark:border dark:border-white/15 dark:bg-[#161616] dark:text-white">
                  <div className="flex items-center justify-between font-semibold">
                    <span className="flex items-center gap-1.5">
                      <Scale className="h-3.5 w-3.5" />
                      <span>60 / 30 / 10 Rule</span>
                    </span>
                    <Badge variant="outline" className="border-current text-[9px]">
                      Offline Vault
                    </Badge>
                  </div>
                  <p className="mt-1 text-[10px] opacity-85">
                    10% monthly savings protected before daily safe spend.
                  </p>
                </div>
              </aside>
            </div>
          )}

          {/* Slide-Up / Slide-Over AI Accountant Sheet (inside phone frame) */}
          {aiOpen && pathname !== "/ai" && (
            <div className="absolute inset-0 z-40">
              <div
                className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
                onClick={() => setAiOpen(false)}
                aria-hidden="true"
              />
              <aside className="absolute inset-x-0 bottom-0 top-10 z-50 flex flex-col overflow-hidden rounded-t-3xl border-t border-border bg-card shadow-2xl">
                <AIPanel onClose={() => setAiOpen(false)} />
              </aside>
            </div>
          )}

          {/* Curved-Notch Bottom Navigation Bar */}
          <CurvedBottomNav
            aiOpen={aiOpen}
            txModalOpen={txModalOpen}
            onNavigateTab={() => setAiOpen(false)}
            onAddTransaction={() => openTxModal("expense")}
          />

          {/* Confirmation Toast */}
          {toastMessage && (
            <div
              role="status"
              className="absolute bottom-24 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#0E3B2E] px-4 py-2 text-xs font-medium text-white shadow-xl dark:bg-white dark:text-black"
            >
              {toastMessage}
            </div>
          )}

          {/* Modals */}
          <TransactionModal
            open={txModalOpen}
            onOpenChange={setTxModalOpen}
            defaultType={txDefaultType}
          />
          <OnboardingModal
            open={onboardingOpen}
            onOpenChange={setOnboardingOpen}
          />

          {/* Quantum-Shield App Lock Gate & Background Privacy Blur */}
          <AppLockGate />
        </div>
      </div>
    </ShellDrawerContext.Provider>
    </ShellMountedContext.Provider>
  );
}
