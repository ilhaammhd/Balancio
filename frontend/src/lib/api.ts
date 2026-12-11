import { todayIsoDate } from "@/lib/on-device/financial-engine";
import {
  getOnDeviceAiStatus,
  hydrateGeminiKeysFromDeviceVault,
  sendOnDeviceAiChat,
} from "@/lib/on-device/gemini-ai";
import {
  flushVault,
  hydrateVaultFromIndexedDb,
  onDeviceDb,
} from "@/lib/on-device/ledger-db";
import {
  decryptVaultPayload,
  encryptVaultPayload,
  isEncryptedVaultEnvelope,
  runQuantumCryptoSelfTest,
  type CryptoSelfTestResult,
} from "@/lib/security/quantum-vault";
import type {
  AIConversation,
  AIMessage,
  AIStatus,
  Budget,
  BudgetStatusItem,
  Category,
  Commitment,
  DashboardData,
  IncomeRecord,
  PeerDebt,
  Profile,
  ReportsData,
  SavingsContribution,
  SavingsGoal,
  SmartFinancialPlan,
  Transaction,
  WalletAccount,
  WalletKind,
  WalletSummaryItem,
  WalletTransfer,
} from "@/lib/types";

export interface BackendHealth {
  status: string;
  app_name: string;
  version: string;
  environment: string;
  default_currency: string;
  default_currency_symbol: string;
  integrations: {
    database_configured: boolean;
    supabase_configured: boolean;
    ai_configured: boolean;
  };
}

const LAST_BACKUP_STORAGE_KEY = "balancio_last_backup_iso_v1";

export function recordBackupTimestamp(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      LAST_BACKUP_STORAGE_KEY,
      new Date().toISOString(),
    );
    window.dispatchEvent(new Event("balancio:backup-updated"));
  } catch {
    // ignore storage errors
  }
}

export function getBackupStatus(): {
  lastBackupIso: string | null;
  daysSinceBackup: number | null;
} {
  if (typeof window === "undefined") {
    return { lastBackupIso: null, daysSinceBackup: null };
  }
  try {
    const raw = window.localStorage.getItem(LAST_BACKUP_STORAGE_KEY);
    if (!raw) return { lastBackupIso: null, daysSinceBackup: null };
    const ts = Date.parse(raw);
    if (!Number.isFinite(ts)) return { lastBackupIso: null, daysSinceBackup: null };
    const diffDays = Math.max(0, Math.floor((Date.now() - ts) / 86_400_000));
    return { lastBackupIso: raw, daysSinceBackup: diffDays };
  } catch {
    return { lastBackupIso: null, daysSinceBackup: null };
  }
}

export function isOnDeviceMode(): boolean {
  if (process.env.NEXT_PUBLIC_APP_MODE === "on_device") {
    return true;
  }
  if (typeof window !== "undefined") {
    const win = window as Window & { Capacitor?: unknown };
    if (
      Boolean(win.Capacitor) ||
      window.location.protocol === "capacitor:" ||
      window.location.protocol === "file:"
    ) {
      return true;
    }
  }
  return false;
}

export function getApiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (typeof window !== "undefined" && !isOnDeviceMode()) {
    // Lazy-load supabase so it is never bundled into the on-device (APK) path.
    const { createBrowserSupabaseClient } = await import("@/lib/supabase/client");
    const supabase = createBrowserSupabaseClient();
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        headers.Authorization = `Bearer ${data.session.access_token}`;
      }
    }
  }
  return headers;
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const authHeaders = await getAuthHeaders();
  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers: {
      ...authHeaders,
      ...(options.headers || {}),
    },
    cache: "no-store",
  });

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const errBody = (await response.json()) as { detail?: string };
      if (errBody.detail) detail = errBody.detail;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke later: some WebViews start the download asynchronously.
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function isNativeCapacitor(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const { Capacitor } = await import("@capacitor/core");
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Saves a text file for the user. On native Android, writes to the app cache
 * via @capacitor/filesystem and opens the system share sheet so the user can
 * save it to Files/Drive/etc. On web, falls back to an anchor download.
 */
async function saveTextFile(
  content: string,
  filename: string,
  mimeType: string,
  title: string,
): Promise<void> {
  if (await isNativeCapacitor()) {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    const result = await Filesystem.writeFile({
      path: filename,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    await Share.share({
      title,
      url: result.uri,
      dialogTitle: "Save or share backup",
    });
    return;
  }
  triggerBlobDownload(new Blob([content], { type: mimeType }), filename);
}

export async function fetchBackendHealth(): Promise<{
  ok: boolean;
  data?: BackendHealth;
  error?: string;
}> {
  if (isOnDeviceMode()) {
    await hydrateVaultFromIndexedDb();
    const ai = getOnDeviceAiStatus();
    return {
      ok: true,
      data: {
        status: "ok",
        app_name: "Balancio Mobile (On-Device)",
        version: "1.0.0",
        environment: "android-on-device",
        default_currency: "INR",
        default_currency_symbol: "₹",
        integrations: {
          database_configured: true,
          supabase_configured: false,
          ai_configured: ai.llm_configured,
        },
      },
    };
  }
  try {
    const data = await apiRequest<BackendHealth>("/api/v1/health");
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Backend API is unreachable on port 8000.",
    };
  }
}

export const api = {
  getDashboard: async (month?: string): Promise<DashboardData> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      const ai = getOnDeviceAiStatus();
      return onDeviceDb.getDashboard(month, ai.llm_configured);
    }
    return apiRequest<DashboardData>(
      `/api/v1/dashboard${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    );
  },

  getProfile: async (): Promise<Profile> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.getProfile();
    }
    return apiRequest<Profile>("/api/v1/profile");
  },

  updateProfile: async (payload: Partial<Profile>): Promise<Profile> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.updateProfile(payload);
    }
    return apiRequest<Profile>("/api/v1/profile", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  completeOnboarding: async (payload: {
    full_name?: string;
    currency_code?: string;
    currency_symbol?: string;
    monthly_income_expected?: number | null;
    salary_day?: number | null;
    next_payday?: string | null;
    starting_balance?: number;
    monthly_savings_target?: number | null;
    commitments?: { title: string; amount: number; due_day: number }[];
    categories?: string[];
  }): Promise<Profile> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.completeOnboarding(payload);
    }
    return apiRequest<Profile>("/api/v1/onboarding", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  toggleDemoMode: async (enabled: boolean): Promise<Profile> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.toggleDemoMode(enabled);
    }
    return apiRequest<Profile>("/api/v1/demo/toggle", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
  },

  resetDemoData: async (): Promise<Profile> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.resetDemoData();
    }
    return apiRequest<Profile>("/api/v1/demo/reset", { method: "POST" });
  },

  listCategories: async (): Promise<Category[]> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.listCategories();
    }
    return apiRequest<Category[]>("/api/v1/categories");
  },

  createCategory: async (payload: {
    name: string;
    kind: "expense" | "income" | "both";
  }): Promise<Category> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.createCategory(payload);
    }
    return apiRequest<Category>("/api/v1/categories", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listTransactions: async (params?: {
    search?: string;
    type?: string;
    category_name?: string;
    month?: string;
    start_date?: string;
    end_date?: string;
  }): Promise<Transaction[]> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.listTransactions(params);
    }
    const qs = new URLSearchParams();
    if (params?.search) qs.set("search", params.search);
    if (params?.type && params.type !== "all") qs.set("type", params.type);
    if (params?.category_name && params.category_name !== "all")
      qs.set("category_name", params.category_name);
    if (params?.month) qs.set("month", params.month);
    if (params?.start_date) qs.set("start_date", params.start_date);
    if (params?.end_date) qs.set("end_date", params.end_date);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiRequest<Transaction[]>(`/api/v1/transactions${suffix}`);
  },

  createTransaction: async (payload: {
    type: "income" | "expense" | "deduction";
    amount: number;
    category_name: string;
    occurred_on: string;
    wallet_id?: string | null;
    merchant?: string;
    notes?: string;
  }): Promise<Transaction> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.createTransaction(payload);
    }
    return apiRequest<Transaction>("/api/v1/transactions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateTransaction: async (
    id: string,
    payload: Partial<{
      type: "income" | "expense" | "deduction";
      amount: number;
      category_name: string;
      occurred_on: string;
      wallet_id: string | null;
      merchant: string;
      notes: string;
    }>,
  ): Promise<Transaction> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.updateTransaction(id, payload);
    }
    return apiRequest<Transaction>(`/api/v1/transactions/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  deleteTransaction: async (id: string): Promise<void> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      onDeviceDb.deleteTransaction(id);
      return;
    }
    return apiRequest<void>(`/api/v1/transactions/${id}`, { method: "DELETE" });
  },

  listIncome: async (): Promise<IncomeRecord[]> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.listIncome();
    }
    return apiRequest<IncomeRecord[]>("/api/v1/income");
  },

  createIncome: async (payload: {
    source_name: string;
    amount: number;
    expected_amount?: number;
    received_date: string;
    is_recurring_salary: boolean;
    record_transaction: boolean;
    notes?: string;
  }): Promise<IncomeRecord> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.createIncome(payload);
    }
    return apiRequest<IncomeRecord>("/api/v1/income", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listCommitments: async (): Promise<Commitment[]> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.listCommitments();
    }
    return apiRequest<Commitment[]>("/api/v1/commitments");
  },

  createCommitment: async (payload: {
    title: string;
    amount: number;
    category_name: string;
    due_day: number;
    next_due_date: string;
    frequency: string;
    reserve_in_safe_spend: boolean;
    notes?: string;
  }): Promise<Commitment> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.createCommitment(payload);
    }
    return apiRequest<Commitment>("/api/v1/commitments", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  payCommitment: async (
    id: string,
    record_expense_transaction = true,
  ): Promise<Commitment> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.payCommitment(id, record_expense_transaction);
    }
    return apiRequest<Commitment>(`/api/v1/commitments/${id}/pay`, {
      method: "POST",
      body: JSON.stringify({ record_expense_transaction }),
    });
  },

  deleteCommitment: async (id: string): Promise<void> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      onDeviceDb.deleteCommitment(id);
      return;
    }
    return apiRequest<void>(`/api/v1/commitments/${id}`, { method: "DELETE" });
  },

  listBudgets: async (month?: string): Promise<Budget[]> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.listBudgets(month);
    }
    return apiRequest<Budget[]>(
      `/api/v1/budgets${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    );
  },

  getBudgetStatuses: async (month?: string): Promise<BudgetStatusItem[]> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.getBudgetStatuses(month);
    }
    return apiRequest<BudgetStatusItem[]>(
      `/api/v1/budgets/status${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    );
  },

  getBudgetRecommendations: async (
    month?: string,
  ): Promise<SmartFinancialPlan> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.getBudgetRecommendations(month);
    }
    return apiRequest<SmartFinancialPlan>(
      `/api/v1/budgets/recommendations${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    );
  },

  applyBudgetRecommendations: async (
    period_month: string,
    categories?: string[],
  ): Promise<Budget[]> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.applyBudgetRecommendations(period_month, categories);
    }
    return apiRequest<Budget[]>("/api/v1/budgets/recommendations/apply", {
      method: "POST",
      body: JSON.stringify({ period_month, categories }),
    });
  },

  createBudget: async (payload: {
    category_name: string;
    period_month: string;
    limit_amount: number;
    alert_threshold_pct?: number;
    notes?: string;
  }): Promise<Budget> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.createBudget(payload);
    }
    return apiRequest<Budget>("/api/v1/budgets", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  deleteBudget: async (id: string): Promise<void> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      onDeviceDb.deleteBudget(id);
      return;
    }
    return apiRequest<void>(`/api/v1/budgets/${id}`, { method: "DELETE" });
  },

  getSavings: async (): Promise<{
    goals: SavingsGoal[];
    contributions: SavingsContribution[];
  }> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.getSavings();
    }
    return apiRequest<{
      goals: SavingsGoal[];
      contributions: SavingsContribution[];
    }>("/api/v1/savings");
  },

  createSavingsGoal: async (payload: {
    name: string;
    target_amount: number;
    current_amount?: number;
    target_date?: string | null;
    monthly_contribution_target?: number | null;
    is_protected?: boolean;
    notes?: string;
  }): Promise<SavingsGoal> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.createSavingsGoal(payload);
    }
    return apiRequest<SavingsGoal>("/api/v1/savings/goals", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  deleteSavingsGoal: async (id: string): Promise<void> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      onDeviceDb.deleteSavingsGoal(id);
      return;
    }
    return apiRequest<void>(`/api/v1/savings/goals/${id}`, {
      method: "DELETE",
    });
  },

  createSavingsContribution: async (payload: {
    goal_id: string;
    amount: number;
    contributed_on: string;
    allocation_type: "reserve" | "external_transfer";
    notes?: string;
  }): Promise<SavingsContribution> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.createSavingsContribution(payload);
    }
    return apiRequest<SavingsContribution>("/api/v1/savings/contributions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listPeerDebts: async (): Promise<PeerDebt[]> => {
    await hydrateVaultFromIndexedDb();
    return onDeviceDb.listPeerDebts();
  },

  createPeerDebt: async (payload: {
    person_name: string;
    direction: "lent" | "borrowed";
    amount: number;
    created_on?: string;
    due_date?: string | null;
    reason?: string;
    affect_cash_balance?: boolean;
  }): Promise<PeerDebt> => {
    await hydrateVaultFromIndexedDb();
    return onDeviceDb.createPeerDebt(payload);
  },

  createSplitBill: async (payload: {
    title: string;
    total_amount: number;
    category_name: string;
    occurred_on?: string;
    friends: string[];
    include_self?: boolean;
    due_date?: string | null;
  }): Promise<{
    transaction: Transaction | null;
    peer_debts: PeerDebt[];
    per_person_amount: string;
  }> => {
    await hydrateVaultFromIndexedDb();
    return onDeviceDb.createSplitBill(payload);
  },

  settlePeerDebt: async (
    id: string,
    payload?: {
      amount?: number;
      settled_on?: string;
      note?: string;
      record_expense_category?: string | null;
    },
  ): Promise<PeerDebt> => {
    await hydrateVaultFromIndexedDb();
    return onDeviceDb.settlePeerDebt(id, payload);
  },

  deletePeerDebt: async (id: string): Promise<void> => {
    await hydrateVaultFromIndexedDb();
    onDeviceDb.deletePeerDebt(id);
  },

  listWallets: async (): Promise<WalletAccount[]> => {
    await hydrateVaultFromIndexedDb();
    return onDeviceDb.listWallets();
  },

  getWalletsOverview: async (
    month?: string,
  ): Promise<{
    summaries: WalletSummaryItem[];
    transfers: WalletTransfer[];
    liquid_cash_balance: string;
    credit_card_due_total: string;
    net_available_balance: string;
  }> => {
    await hydrateVaultFromIndexedDb();
    return onDeviceDb.getWalletsOverview(month);
  },

  createWallet: async (payload: {
    name: string;
    kind: WalletKind;
    opening_balance?: number;
    credit_limit?: number | null;
    due_day?: number | null;
    is_default?: boolean;
  }): Promise<WalletAccount> => {
    await hydrateVaultFromIndexedDb();
    return onDeviceDb.createWallet(payload);
  },

  updateWallet: async (
    id: string,
    payload: Partial<{
      name: string;
      opening_balance: number;
      credit_limit: number | null;
      due_day: number | null;
      is_default: boolean;
    }>,
  ): Promise<WalletAccount> => {
    await hydrateVaultFromIndexedDb();
    return onDeviceDb.updateWallet(id, payload);
  },

  deleteWallet: async (id: string): Promise<void> => {
    await hydrateVaultFromIndexedDb();
    onDeviceDb.deleteWallet(id);
  },

  createWalletTransfer: async (payload: {
    from_wallet_id: string;
    to_wallet_id: string;
    amount: number;
    transferred_on?: string;
    note?: string;
  }): Promise<WalletTransfer> => {
    await hydrateVaultFromIndexedDb();
    return onDeviceDb.createWalletTransfer(payload);
  },

  deleteWalletTransfer: async (id: string): Promise<void> => {
    await hydrateVaultFromIndexedDb();
    onDeviceDb.deleteWalletTransfer(id);
  },

  getReports: async (months = 6): Promise<ReportsData> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.getReports(months);
    }
    return apiRequest<ReportsData>(`/api/v1/reports?months=${months}`);
  },

  downloadCsv: async () => {
    const filename = `balancio-ledger-${todayIsoDate()}.csv`;
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      const csv = onDeviceDb.exportCsvString();
      await saveTextFile(
        csv,
        filename,
        "text/csv;charset=utf-8",
        "Balancio ledger export",
      );
      return;
    }
    const authHeaders = await getAuthHeaders();
    const res = await fetch(`${getApiBaseUrl()}/api/v1/reports/export.csv`, {
      headers: authHeaders,
    });
    if (!res.ok) {
      throw new Error(`Failed to export CSV (${res.status})`);
    }
    const blob = await res.blob();
    triggerBlobDownload(blob, filename);
  },

  downloadFullBackupJson: async () => {
    await hydrateVaultFromIndexedDb();
    const json = onDeviceDb.exportFullBackupJson();
    await saveTextFile(
      json,
      `balancio-backup-${todayIsoDate()}.json`,
      "application/json;charset=utf-8",
      "Balancio backup",
    );
    recordBackupTimestamp();
  },

  downloadEncryptedBackupJson: async (passphrase: string) => {
    await hydrateVaultFromIndexedDb();
    const plainJson = onDeviceDb.exportFullBackupJson();
    const encryptedEnvelope = await encryptVaultPayload(plainJson, passphrase);
    await saveTextFile(
      encryptedEnvelope,
      `balancio-quantum-vault-${todayIsoDate()}.json`,
      "application/json;charset=utf-8",
      "Balancio Quantum-Shield encrypted backup",
    );
    recordBackupTimestamp();
  },

  restoreFullBackupJson: async (rawJson: string, passphrase?: string) => {
    await hydrateVaultFromIndexedDb();
    const env = isEncryptedVaultEnvelope(rawJson);
    const resolvedJson = env
      ? await decryptVaultPayload(rawJson, passphrase || "")
      : rawJson;
    onDeviceDb.importFullBackupJson(resolvedJson);
    // Persist immediately: callers may reload the page right after restoring.
    flushVault();
    recordBackupTimestamp();
  },

  runSecuritySelfTest: async (): Promise<CryptoSelfTestResult> => {
    await hydrateVaultFromIndexedDb();
    await hydrateGeminiKeysFromDeviceVault();
    const sample = onDeviceDb.exportFullBackupJson();
    return runQuantumCryptoSelfTest(sample);
  },

  getAiStatus: async (): Promise<AIStatus> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      await hydrateGeminiKeysFromDeviceVault();
      return getOnDeviceAiStatus();
    }
    return apiRequest<AIStatus>("/api/v1/ai/status");
  },

  listConversations: async (): Promise<AIConversation[]> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.listConversations();
    }
    return apiRequest<AIConversation[]>("/api/v1/ai/conversations");
  },

  listMessages: async (conversationId: string): Promise<AIMessage[]> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.listMessages(conversationId);
    }
    return apiRequest<AIMessage[]>(
      `/api/v1/ai/conversations/${conversationId}/messages`,
    );
  },

  sendAiChat: async (payload: {
    message: string;
    conversation_id?: string;
    active_month?: string;
  }): Promise<{
    conversation_id: string;
    user_message: AIMessage;
    assistant_message: AIMessage;
    data_mutated: boolean;
  }> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      await hydrateGeminiKeysFromDeviceVault();
      return sendOnDeviceAiChat(payload);
    }
    return apiRequest<{
      conversation_id: string;
      user_message: AIMessage;
      assistant_message: AIMessage;
      data_mutated: boolean;
    }>("/api/v1/ai/chat", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  confirmAiAction: async (
    messageId: string,
    decision: "confirm" | "reject",
  ): Promise<{ message: AIMessage; data_mutated: boolean }> => {
    if (isOnDeviceMode()) {
      await hydrateVaultFromIndexedDb();
      return onDeviceDb.resolvePendingMessage(messageId, decision);
    }
    return apiRequest<{ message: AIMessage; data_mutated: boolean }>(
      `/api/v1/ai/confirm/${messageId}`,
      {
        method: "POST",
        body: JSON.stringify({ decision }),
      },
    );
  },
};
