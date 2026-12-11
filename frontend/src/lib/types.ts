export interface Profile {
  id: string;
  full_name: string;
  currency_code: string;
  currency_symbol: string;
  monthly_income_expected: string | null;
  salary_day: number | null;
  next_payday: string | null;
  starting_balance: string;
  starting_balance_as_of: string | null;
  monthly_savings_target: string | null;
  theme: "dark" | "light" | "system";
  onboarding_completed: boolean;
  demo_mode_enabled: boolean;
}

export interface Category {
  id: string;
  name: string;
  kind: "expense" | "income" | "both";
  color: string | null;
  icon: string | null;
  is_default: boolean;
}

export interface Transaction {
  id: string;
  type: "income" | "expense" | "deduction";
  amount: string;
  currency_code: string;
  category_id: string | null;
  category_name: string;
  wallet_id?: string | null;
  wallet_name?: string | null;
  occurred_on: string;
  merchant: string | null;
  notes: string | null;
  source: string;
  is_demo: boolean;
  created_at: string;
}

export type WalletKind = "bank" | "cash" | "credit_card" | "digital_wallet";

export interface WalletAccount {
  id: string;
  name: string;
  kind: WalletKind;
  opening_balance: string;
  credit_limit: string | null;
  due_day: number | null;
  is_default: boolean;
  is_demo: boolean;
  created_at: string;
}

export interface WalletTransfer {
  id: string;
  from_wallet_id: string;
  to_wallet_id: string;
  amount: string;
  transferred_on: string;
  note: string | null;
  is_demo: boolean;
  created_at: string;
}

export interface WalletSummaryItem {
  wallet: WalletAccount;
  /** Live cash for bank/cash/digital_wallet; live unpaid statement/card debt for credit_card. */
  current_balance: string;
  available_credit: string | null;
  utilization_pct: string | null;
  monthly_inflow: string;
  monthly_outflow: string;
}

export interface IncomeRecord {
  id: string;
  source_name: string;
  expected_amount: string | null;
  amount: string;
  currency_code: string;
  received_date: string;
  status: string;
  is_recurring_salary: boolean;
  transaction_id: string | null;
  notes: string | null;
  is_demo: boolean;
}

export interface Budget {
  id: string;
  category_name: string;
  period_month: string;
  limit_amount: string;
  currency_code: string;
  alert_threshold_pct: string;
  notes: string | null;
  is_demo: boolean;
}

export interface Commitment {
  id: string;
  title: string;
  amount: string;
  currency_code: string;
  category_name: string;
  due_day: number;
  next_due_date: string;
  frequency: "monthly" | "weekly" | "quarterly" | "yearly" | "one_time";
  status: "upcoming" | "paid" | "paused";
  last_paid_date: string | null;
  last_transaction_id: string | null;
  reserve_in_safe_spend: boolean;
  notes: string | null;
  is_demo: boolean;
}

export interface SavingsGoal {
  id: string;
  name: string;
  target_amount: string;
  current_amount: string;
  currency_code: string;
  target_date: string | null;
  monthly_contribution_target: string | null;
  is_protected: boolean;
  status: "active" | "completed" | "paused";
  progress_pct: string;
  notes: string | null;
  is_demo: boolean;
}

export interface SavingsContribution {
  id: string;
  goal_id: string;
  amount: string;
  contributed_on: string;
  allocation_type: "reserve" | "external_transfer";
  transaction_id: string | null;
  notes: string | null;
  is_demo: boolean;
}

export interface PeerDebtSettlement {
  id: string;
  amount: string;
  settled_on: string;
  note: string | null;
  transaction_id?: string | null;
}

export interface PeerDebt {
  id: string;
  person_name: string;
  direction: "lent" | "borrowed";
  principal_amount: string;
  settled_amount: string;
  remaining_amount: string;
  currency_code: string;
  created_on: string;
  due_date: string | null;
  reason: string | null;
  status: "pending" | "settled";
  settled_on: string | null;
  affect_cash_balance: boolean;
  split_group_id: string | null;
  settlements: PeerDebtSettlement[];
  is_demo: boolean;
  created_at: string;
}

export interface CategorySpendItem {
  category_name: string;
  amount: string;
  share_pct: string;
}

export interface BudgetStatusItem {
  budget_id: string;
  category_name: string;
  limit_amount: string;
  spent_amount: string;
  remaining_amount: string;
  utilization_pct: string;
  alert_threshold_pct: string;
  status: "ok" | "warning" | "exceeded";
}

export interface AccountantInsight {
  level: "positive" | "info" | "warning" | "critical";
  title: string;
  detail: string;
}

export interface FinancialSnapshot {
  as_of_date: string;
  period_month: string;
  currency_code: string;
  currency_symbol: string;
  starting_balance: string;
  recorded_balance: string;
  available_balance: string;
  monthly_income: string;
  total_expenses: string;
  monthly_deductions: string;
  today_spending: string;
  average_monthly_spending: string;
  active_spending_months: number;
  monthly_net_savings: string;
  weekly_expenses: string;
  reserved_commitments: string;
  protected_savings_reserved: string;
  total_savings_accumulated: string;
  savings_target_total: string;
  monthly_savings_contributed: string;
  discretionary_remaining: string;
  effective_payday: string;
  days_until_payday: number;
  payday_overdue: boolean;
  daily_safe_to_spend: string;
  is_deficit: boolean;
  will_last_until_payday: boolean;
  savings_rate_pct: string;
  monthly_budget_limit_total: string;
  monthly_budget_spent_total: string;
  category_breakdown: CategorySpendItem[];
  budget_statuses: BudgetStatusItem[];
  insights: AccountantInsight[];
  balance_sparkline: { date: string; balance: number }[];
  monthly_cashflow_series: { month: string; income: number; expenses: number }[];
  peer_lent_total?: string;
  peer_borrowed_total?: string;
  liquid_cash_balance?: string;
  credit_card_due_total?: string;
}

export interface DashboardData {
  profile: Profile;
  snapshot: FinancialSnapshot;
  recent_transactions: Transaction[];
  upcoming_commitments: Commitment[];
  savings_goals: SavingsGoal[];
  peer_debts?: PeerDebt[];
  wallet_summaries?: WalletSummaryItem[];
  has_real_records: boolean;
  ai_configured: boolean;
}

export interface MonthlyReportPoint {
  month: string;
  income: string;
  expenses: string;
  savings: string;
  savings_rate_pct: string;
}

export interface ReportsData {
  currency_code: string;
  currency_symbol: string;
  monthly_series: MonthlyReportPoint[];
  category_breakdown: CategorySpendItem[];
  total_income: string;
  total_expenses: string;
  total_savings: string;
  average_savings_rate_pct: string;
}

export interface AIStatus {
  llm_configured: boolean;
  provider: string;
  model: string;
  mode: "llm_tool_calling" | "deterministic_fallback";
  total_keys?: number;
  active_keys?: number;
  fallback_models?: string[];
  message: string;
}

export interface RecommendedCategoryLimit {
  category_name: string;
  tier: "essential" | "discretionary";
  current_month_spent: string;
  historical_monthly_avg: string;
  existing_limit: string | null;
  recommended_limit: string;
  recommended_share_pct: string;
  action: "trim" | "maintain" | "set_cap";
  rationale: string;
}

export interface InvestmentBucketRecommendation {
  bucket_name: string;
  vehicle_examples: string;
  allocation_pct: string;
  monthly_amount: string;
  purpose: string;
}

export interface SmartFinancialPlan {
  period_month: string;
  currency_code: string;
  currency_symbol: string;
  income_basis: string;
  income_source: string;
  fixed_commitments_monthly: string;
  needs_recommended: string;
  needs_pct: string;
  wants_recommended: string;
  wants_pct: string;
  invest_recommended: string;
  invest_pct: string;
  recommended_daily_discretionary: string;
  emergency_fund_target: string;
  emergency_fund_current: string;
  emergency_coverage_months: string;
  headline: string;
  coaching_notes: string[];
  category_recommendations: RecommendedCategoryLimit[];
  investment_allocations: InvestmentBucketRecommendation[];
}

export interface PendingActionPayload {
  action_type:
    | "add_transaction"
    | "create_savings_goal"
    | "apply_recommended_budgets"
    | "create_commitment"
    | "set_category_budget"
    | "create_peer_debt"
    | "transfer_wallet";
  summary: string;
  data: Record<string, unknown>;
}

export interface AIMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  tool_name: string | null;
  tool_result: Record<string, unknown> | null;
  requires_confirmation: boolean;
  confirmation_status: "pending" | "confirmed" | "rejected" | null;
  pending_action: PendingActionPayload | null;
  suggestions?: string[];
  created_at: string;
}

export interface AIConversation {
  id: string;
  title: string;
  updated_at: string;
}

