"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { DashboardData } from "@/lib/types";

interface FinanceContextValue {
  dashboard: DashboardData | null;
  loading: boolean;
  error: string | null;
  activeMonth: string;
  setActiveMonth: (month: string) => void;
  refreshDashboard: () => Promise<void>;
  dataVersion: number;
  notifyDataMutated: () => void;
  aiOpen: boolean;
  setAiOpen: (open: boolean) => void;
  pendingPrompt: string | null;
  clearPendingPrompt: () => void;
  askAccountant: (prompt: string) => void;
  txModalOpen: boolean;
  setTxModalOpen: (open: boolean) => void;
  txDefaultType: "income" | "expense" | "deduction";
  openTxModal: (defaultType?: "income" | "expense" | "deduction") => void;
  onboardingOpen: boolean;
  setOnboardingOpen: (open: boolean) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
}

const FinanceContext = React.createContext<FinanceContextValue | null>(null);

function currentMonthStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function FinanceProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [activeMonth, setActiveMonth] = React.useState<string>(currentMonthStr);
  const [dashboard, setDashboard] = React.useState<DashboardData | null>(null);
  const [loading, setLoading] = React.useState<boolean>(true);
  const [error, setError] = React.useState<string | null>(null);
  const [dataVersion, setDataVersion] = React.useState<number>(0);
  const [aiOpenState, setAiOpenState] = React.useState<boolean>(false);
  const [pendingPrompt, setPendingPrompt] = React.useState<string | null>(null);
  const [txModalOpen, setTxModalOpen] = React.useState<boolean>(false);
  const [txDefaultType, setTxDefaultType] = React.useState<
    "income" | "expense" | "deduction"
  >("expense");
  const [onboardingOpen, setOnboardingOpen] = React.useState<boolean>(false);
  const [toastMessage, setToastMessage] = React.useState<string | null>(null);

  // Read the latest pathname via a ref so navigation callbacks keep a stable
  // identity across route changes (avoids re-rendering every consumer).
  const pathnameRef = React.useRef(pathname);
  pathnameRef.current = pathname;

  const setAiOpen = React.useCallback(
    (open: boolean) => {
      setAiOpenState(false);
      if (open && !pathnameRef.current.startsWith("/ai")) {
        router.push("/ai");
      }
    },
    [router],
  );

  // Monotonic request id so a slow, stale response never overwrites a newer one.
  const requestIdRef = React.useRef(0);

  const refreshDashboard = React.useCallback(async () => {
    const reqId = ++requestIdRef.current;
    try {
      setError(null);
      const data = await api.getDashboard(activeMonth);
      if (reqId === requestIdRef.current) setDashboard(data);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setError(
        err instanceof Error ? err.message : "Failed to load financial data.",
      );
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [activeMonth]);

  React.useEffect(() => {
    void refreshDashboard();
  }, [refreshDashboard, dataVersion]);

  const notifyDataMutated = React.useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  const askAccountant = React.useCallback(
    (prompt: string) => {
      setPendingPrompt(prompt);
      setAiOpenState(false);
      if (!pathnameRef.current.startsWith("/ai")) {
        router.push("/ai");
      }
    },
    [router],
  );

  const clearPendingPrompt = React.useCallback(() => {
    setPendingPrompt(null);
  }, []);

  const openTxModal = React.useCallback(
    (defaultType: "income" | "expense" | "deduction" = "expense") => {
      setTxDefaultType(defaultType);
      setTxModalOpen(true);
    },
    [],
  );

  const showToast = React.useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  React.useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const value = React.useMemo<FinanceContextValue>(
    () => ({
      dashboard,
      loading,
      error,
      activeMonth,
      setActiveMonth,
      refreshDashboard,
      dataVersion,
      notifyDataMutated,
      aiOpen: aiOpenState,
      setAiOpen,
      pendingPrompt,
      clearPendingPrompt,
      askAccountant,
      txModalOpen,
      setTxModalOpen,
      txDefaultType,
      openTxModal,
      onboardingOpen,
      setOnboardingOpen,
      toastMessage,
      showToast,
    }),
    [
      dashboard,
      loading,
      error,
      activeMonth,
      refreshDashboard,
      dataVersion,
      notifyDataMutated,
      aiOpenState,
      setAiOpen,
      pendingPrompt,
      clearPendingPrompt,
      askAccountant,
      txModalOpen,
      txDefaultType,
      openTxModal,
      onboardingOpen,
      toastMessage,
      showToast,
    ],
  );

  return (
    <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>
  );
}

export function useFinance() {
  const ctx = React.useContext(FinanceContext);
  if (!ctx) {
    throw new Error("useFinance must be used inside FinanceProvider");
  }
  return ctx;
}
