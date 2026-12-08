import { createBrowserSupabaseClient } from "@/lib/supabase/client";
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
  Profile,
  ReportsData,
  SavingsContribution,
  SavingsGoal,
  SmartFinancialPlan,
  Transaction,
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

export function getApiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (typeof window !== "undefined") {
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

export async function fetchBackendHealth(): Promise<{
  ok: boolean;
  data?: BackendHealth;
  error?: string;
}> {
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
  getDashboard: (month?: string) =>
    apiRequest<DashboardData>(
      `/api/v1/dashboard${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    ),

  getProfile: () => apiRequest<Profile>("/api/v1/profile"),
  updateProfile: (payload: Partial<Profile>) =>
    apiRequest<Profile>("/api/v1/profile", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  completeOnboarding: (payload: {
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
  }) =>
    apiRequest<Profile>("/api/v1/onboarding", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  toggleDemoMode: (enabled: boolean) =>
    apiRequest<Profile>("/api/v1/demo/toggle", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    }),
  resetDemoData: () =>
    apiRequest<Profile>("/api/v1/demo/reset", { method: "POST" }),

  listCategories: () => apiRequest<Category[]>("/api/v1/categories"),
  createCategory: (payload: { name: string; kind: "expense" | "income" | "both" }) =>
    apiRequest<Category>("/api/v1/categories", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listTransactions: (params?: {
    search?: string;
    type?: string;
    category_name?: string;
    month?: string;
    start_date?: string;
    end_date?: string;
  }) => {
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
  createTransaction: (payload: {
    type: "income" | "expense" | "deduction";
    amount: number;
    category_name: string;
    occurred_on: string;
    merchant?: string;
    notes?: string;
  }) =>
    apiRequest<Transaction>("/api/v1/transactions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateTransaction: (
    id: string,
    payload: Partial<{
      type: "income" | "expense" | "deduction";
      amount: number;
      category_name: string;
      occurred_on: string;
      merchant: string;
      notes: string;
    }>,
  ) =>
    apiRequest<Transaction>(`/api/v1/transactions/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteTransaction: (id: string) =>
    apiRequest<void>(`/api/v1/transactions/${id}`, { method: "DELETE" }),

  listIncome: () => apiRequest<IncomeRecord[]>("/api/v1/income"),
  createIncome: (payload: {
    source_name: string;
    amount: number;
    expected_amount?: number;
    received_date: string;
    is_recurring_salary: boolean;
    record_transaction: boolean;
    notes?: string;
  }) =>
    apiRequest<IncomeRecord>("/api/v1/income", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listCommitments: () => apiRequest<Commitment[]>("/api/v1/commitments"),
  createCommitment: (payload: {
    title: string;
    amount: number;
    category_name: string;
    due_day: number;
    next_due_date: string;
    frequency: string;
    reserve_in_safe_spend: boolean;
    notes?: string;
  }) =>
    apiRequest<Commitment>("/api/v1/commitments", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  payCommitment: (id: string, record_expense_transaction = true) =>
    apiRequest<Commitment>(`/api/v1/commitments/${id}/pay`, {
      method: "POST",
      body: JSON.stringify({ record_expense_transaction }),
    }),
  deleteCommitment: (id: string) =>
    apiRequest<void>(`/api/v1/commitments/${id}`, { method: "DELETE" }),

  listBudgets: (month?: string) =>
    apiRequest<Budget[]>(
      `/api/v1/budgets${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    ),
  getBudgetStatuses: (month?: string) =>
    apiRequest<BudgetStatusItem[]>(
      `/api/v1/budgets/status${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    ),
  getBudgetRecommendations: (month?: string) =>
    apiRequest<SmartFinancialPlan>(
      `/api/v1/budgets/recommendations${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    ),
  applyBudgetRecommendations: (period_month: string, categories?: string[]) =>
    apiRequest<Budget[]>("/api/v1/budgets/recommendations/apply", {
      method: "POST",
      body: JSON.stringify({ period_month, categories }),
    }),
  createBudget: (payload: {
    category_name: string;
    period_month: string;
    limit_amount: number;
    alert_threshold_pct?: number;
    notes?: string;
  }) =>
    apiRequest<Budget>("/api/v1/budgets", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteBudget: (id: string) =>
    apiRequest<void>(`/api/v1/budgets/${id}`, { method: "DELETE" }),

  getSavings: () =>
    apiRequest<{ goals: SavingsGoal[]; contributions: SavingsContribution[] }>(
      "/api/v1/savings",
    ),
  createSavingsGoal: (payload: {
    name: string;
    target_amount: number;
    current_amount?: number;
    target_date?: string | null;
    monthly_contribution_target?: number | null;
    is_protected?: boolean;
    notes?: string;
  }) =>
    apiRequest<SavingsGoal>("/api/v1/savings/goals", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteSavingsGoal: (id: string) =>
    apiRequest<void>(`/api/v1/savings/goals/${id}`, { method: "DELETE" }),
  createSavingsContribution: (payload: {
    goal_id: string;
    amount: number;
    contributed_on: string;
    allocation_type: "reserve" | "external_transfer";
    notes?: string;
  }) =>
    apiRequest<SavingsContribution>("/api/v1/savings/contributions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getReports: (months = 6) =>
    apiRequest<ReportsData>(`/api/v1/reports?months=${months}`),
  getCsvExportUrl: () => `${getApiBaseUrl()}/api/v1/reports/export.csv`,
  downloadCsv: async () => {
    const authHeaders = await getAuthHeaders();
    const res = await fetch(`${getApiBaseUrl()}/api/v1/reports/export.csv`, {
      headers: authHeaders,
    });
    if (!res.ok) {
      throw new Error(`Failed to export CSV (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `balancio-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  getAiStatus: () => apiRequest<AIStatus>("/api/v1/ai/status"),
  listConversations: () => apiRequest<AIConversation[]>("/api/v1/ai/conversations"),
  listMessages: (conversationId: string) =>
    apiRequest<AIMessage[]>(`/api/v1/ai/conversations/${conversationId}/messages`),
  sendAiChat: (payload: {
    message: string;
    conversation_id?: string;
    active_month?: string;
  }) =>
    apiRequest<{
      conversation_id: string;
      user_message: AIMessage;
      assistant_message: AIMessage;
      data_mutated: boolean;
    }>("/api/v1/ai/chat", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  confirmAiAction: (messageId: string, decision: "confirm" | "reject") =>
    apiRequest<{ message: AIMessage; data_mutated: boolean }>(
      `/api/v1/ai/confirm/${messageId}`,
      {
        method: "POST",
        body: JSON.stringify({ decision }),
      },
    ),
};
