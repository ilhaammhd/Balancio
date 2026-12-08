from datetime import date, datetime
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


class ProfileOut(BaseModel):
    id: str
    full_name: str = ""
    currency_code: str = "INR"
    currency_symbol: str = "₹"
    monthly_income_expected: Optional[Decimal] = None
    salary_day: Optional[int] = None
    next_payday: Optional[date] = None
    starting_balance: Decimal = Decimal("0.00")
    starting_balance_as_of: Optional[date] = None
    monthly_savings_target: Optional[Decimal] = None
    theme: Literal["dark", "light", "system"] = "dark"
    onboarding_completed: bool = False
    demo_mode_enabled: bool = False


class ProfileUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, max_length=120)
    currency_code: Optional[str] = Field(default=None, pattern=r"^[A-Z]{3}$")
    currency_symbol: Optional[str] = Field(default=None, min_length=1, max_length=5)
    monthly_income_expected: Optional[Decimal] = Field(default=None, ge=0)
    salary_day: Optional[int] = Field(default=None, ge=1, le=31)
    next_payday: Optional[date] = None
    starting_balance: Optional[Decimal] = None
    starting_balance_as_of: Optional[date] = None
    monthly_savings_target: Optional[Decimal] = Field(default=None, ge=0)
    theme: Optional[Literal["dark", "light", "system"]] = None
    onboarding_completed: Optional[bool] = None
    demo_mode_enabled: Optional[bool] = None


class OnboardingCommitmentInput(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    amount: Decimal = Field(gt=0)
    due_day: int = Field(ge=1, le=31)
    category_name: str = Field(default="Bills & Commitments", min_length=1, max_length=60)


class OnboardingPayload(BaseModel):
    full_name: Optional[str] = Field(default="", max_length=120)
    currency_code: str = Field(default="INR", pattern=r"^[A-Z]{3}$")
    currency_symbol: str = Field(default="₹", min_length=1, max_length=5)
    monthly_income_expected: Optional[Decimal] = Field(default=None, ge=0)
    salary_day: Optional[int] = Field(default=None, ge=1, le=31)
    next_payday: Optional[date] = None
    starting_balance: Decimal = Decimal("0.00")
    starting_balance_as_of: Optional[date] = None
    monthly_savings_target: Optional[Decimal] = Field(default=None, ge=0)
    commitments: list[OnboardingCommitmentInput] = Field(default_factory=list)
    categories: list[str] = Field(default_factory=list)


class CategoryOut(BaseModel):
    id: str
    name: str
    kind: Literal["expense", "income", "both"]
    color: Optional[str] = None
    icon: Optional[str] = None
    is_default: bool = False


class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    kind: Literal["expense", "income", "both"] = "expense"
    color: Optional[str] = Field(default="#10B981", pattern=r"^#[0-9A-Fa-f]{6}$")


class TransactionCreate(BaseModel):
    type: Literal["income", "expense", "deduction"]
    amount: Decimal = Field(gt=0)
    category_name: str = Field(default="Other", min_length=1, max_length=60)
    category_id: Optional[str] = None
    occurred_on: date
    merchant: Optional[str] = Field(default=None, max_length=120)
    notes: Optional[str] = Field(default=None, max_length=500)
    source: Literal[
        "manual", "ai_confirmed", "commitment", "salary", "savings_transfer", "demo"
    ] = "manual"

    @field_validator("amount")
    @classmethod
    def quantize_amount(cls, value: Decimal) -> Decimal:
        return value.quantize(Decimal("0.01"))


class TransactionUpdate(BaseModel):
    type: Optional[Literal["income", "expense", "deduction"]] = None
    amount: Optional[Decimal] = Field(default=None, gt=0)
    category_name: Optional[str] = Field(default=None, min_length=1, max_length=60)
    category_id: Optional[str] = None
    occurred_on: Optional[date] = None
    merchant: Optional[str] = Field(default=None, max_length=120)
    notes: Optional[str] = Field(default=None, max_length=500)


class TransactionOut(BaseModel):
    id: str
    type: Literal["income", "expense", "deduction"]
    amount: Decimal
    currency_code: str
    category_id: Optional[str] = None
    category_name: str
    occurred_on: date
    merchant: Optional[str] = None
    notes: Optional[str] = None
    source: str
    is_demo: bool = False
    created_at: datetime


class IncomeRecordCreate(BaseModel):
    source_name: str = Field(min_length=1, max_length=100)
    amount: Decimal = Field(gt=0)
    expected_amount: Optional[Decimal] = Field(default=None, ge=0)
    received_date: date
    is_recurring_salary: bool = True
    record_transaction: bool = True
    notes: Optional[str] = Field(default=None, max_length=500)


class IncomeRecordOut(BaseModel):
    id: str
    source_name: str
    expected_amount: Optional[Decimal] = None
    amount: Decimal
    currency_code: str
    received_date: date
    status: str
    is_recurring_salary: bool
    transaction_id: Optional[str] = None
    notes: Optional[str] = None
    is_demo: bool = False


class BudgetCreate(BaseModel):
    category_name: str = Field(min_length=1, max_length=60)
    period_month: str = Field(pattern=r"^\d{4}-\d{2}$")
    limit_amount: Decimal = Field(ge=0)
    alert_threshold_pct: Decimal = Field(default=Decimal("80.00"), gt=0, le=100)
    notes: Optional[str] = Field(default=None, max_length=300)


class BudgetUpdate(BaseModel):
    limit_amount: Optional[Decimal] = Field(default=None, ge=0)
    alert_threshold_pct: Optional[Decimal] = Field(default=None, gt=0, le=100)
    notes: Optional[str] = Field(default=None, max_length=300)


class BudgetOut(BaseModel):
    id: str
    category_name: str
    period_month: date
    limit_amount: Decimal
    currency_code: str
    alert_threshold_pct: Decimal
    notes: Optional[str] = None
    is_demo: bool = False


class CommitmentCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    amount: Decimal = Field(gt=0)
    category_name: str = Field(default="Bills & Commitments", min_length=1, max_length=60)
    due_day: int = Field(ge=1, le=31)
    next_due_date: date
    frequency: Literal["monthly", "weekly", "quarterly", "yearly", "one_time"] = "monthly"
    reserve_in_safe_spend: bool = True
    notes: Optional[str] = Field(default=None, max_length=300)


class CommitmentUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    amount: Optional[Decimal] = Field(default=None, gt=0)
    category_name: Optional[str] = Field(default=None, min_length=1, max_length=60)
    due_day: Optional[int] = Field(default=None, ge=1, le=31)
    next_due_date: Optional[date] = None
    frequency: Optional[Literal["monthly", "weekly", "quarterly", "yearly", "one_time"]] = None
    status: Optional[Literal["upcoming", "paid", "paused"]] = None
    reserve_in_safe_spend: Optional[bool] = None
    notes: Optional[str] = Field(default=None, max_length=300)


class CommitmentPayRequest(BaseModel):
    paid_on: Optional[date] = None
    record_expense_transaction: bool = True


class CommitmentOut(BaseModel):
    id: str
    title: str
    amount: Decimal
    currency_code: str
    category_name: str
    due_day: int
    next_due_date: date
    frequency: str
    status: str
    last_paid_date: Optional[date] = None
    last_transaction_id: Optional[str] = None
    reserve_in_safe_spend: bool
    notes: Optional[str] = None
    is_demo: bool = False


class SavingsGoalCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    target_amount: Decimal = Field(gt=0)
    current_amount: Decimal = Field(default=Decimal("0.00"), ge=0)
    target_date: Optional[date] = None
    monthly_contribution_target: Optional[Decimal] = Field(default=None, ge=0)
    is_protected: bool = True
    notes: Optional[str] = Field(default=None, max_length=300)


class SavingsGoalUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    target_amount: Optional[Decimal] = Field(default=None, gt=0)
    target_date: Optional[date] = None
    monthly_contribution_target: Optional[Decimal] = Field(default=None, ge=0)
    is_protected: Optional[bool] = None
    status: Optional[Literal["active", "completed", "paused"]] = None
    notes: Optional[str] = Field(default=None, max_length=300)


class SavingsGoalOut(BaseModel):
    id: str
    name: str
    target_amount: Decimal
    current_amount: Decimal
    currency_code: str
    target_date: Optional[date] = None
    monthly_contribution_target: Optional[Decimal] = None
    is_protected: bool
    status: str
    progress_pct: Decimal = Decimal("0.00")
    notes: Optional[str] = None
    is_demo: bool = False


class SavingsContributionCreate(BaseModel):
    goal_id: str
    amount: Decimal = Field(gt=0)
    contributed_on: date
    allocation_type: Literal["reserve", "external_transfer"] = "reserve"
    notes: Optional[str] = Field(default=None, max_length=300)


class SavingsContributionOut(BaseModel):
    id: str
    goal_id: str
    amount: Decimal
    contributed_on: date
    allocation_type: str
    transaction_id: Optional[str] = None
    notes: Optional[str] = None
    is_demo: bool = False


class CategorySpendItem(BaseModel):
    category_name: str
    amount: Decimal
    share_pct: Decimal


class BudgetStatusItem(BaseModel):
    budget_id: str
    category_name: str
    limit_amount: Decimal
    spent_amount: Decimal
    remaining_amount: Decimal
    utilization_pct: Decimal
    alert_threshold_pct: Decimal
    status: Literal["ok", "warning", "exceeded"]


class AccountantInsight(BaseModel):
    level: Literal["positive", "info", "warning", "critical"]
    title: str
    detail: str


class FinancialSnapshot(BaseModel):
    as_of_date: date
    period_month: str
    currency_code: str
    currency_symbol: str
    starting_balance: Decimal
    recorded_balance: Decimal
    available_balance: Decimal
    monthly_income: Decimal
    total_expenses: Decimal
    monthly_deductions: Decimal
    today_spending: Decimal
    average_monthly_spending: Decimal
    active_spending_months: int
    monthly_net_savings: Decimal
    weekly_expenses: Decimal
    reserved_commitments: Decimal
    protected_savings_reserved: Decimal
    total_savings_accumulated: Decimal
    savings_target_total: Decimal
    monthly_savings_contributed: Decimal
    discretionary_remaining: Decimal
    effective_payday: date
    days_until_payday: int
    payday_overdue: bool
    daily_safe_to_spend: Decimal
    is_deficit: bool
    will_last_until_payday: bool
    savings_rate_pct: Decimal
    monthly_budget_limit_total: Decimal
    monthly_budget_spent_total: Decimal
    category_breakdown: list[CategorySpendItem]
    budget_statuses: list[BudgetStatusItem]
    insights: list[AccountantInsight]
    balance_sparkline: list[dict[str, str | float]]
    monthly_cashflow_series: list[dict[str, str | float]]


class DashboardResponse(BaseModel):
    profile: ProfileOut
    snapshot: FinancialSnapshot
    recent_transactions: list[TransactionOut]
    upcoming_commitments: list[CommitmentOut]
    savings_goals: list[SavingsGoalOut]
    has_real_records: bool
    ai_configured: bool


class MonthlyReportPoint(BaseModel):
    month: str
    income: Decimal
    expenses: Decimal
    savings: Decimal
    savings_rate_pct: Decimal


class ReportsResponse(BaseModel):
    currency_code: str
    currency_symbol: str
    monthly_series: list[MonthlyReportPoint]
    category_breakdown: list[CategorySpendItem]
    total_income: Decimal
    total_expenses: Decimal
    total_savings: Decimal
    average_savings_rate_pct: Decimal


class AIStatusResponse(BaseModel):
    llm_configured: bool
    provider: str
    model: str
    mode: Literal["llm_tool_calling", "deterministic_fallback"]
    total_keys: int = 0
    active_keys: int = 0
    fallback_models: list[str] = Field(default_factory=list)
    message: str


class AIConversationOut(BaseModel):
    id: str
    title: str
    updated_at: datetime


class RecommendedCategoryLimit(BaseModel):
    category_name: str
    tier: Literal["essential", "discretionary"]
    current_month_spent: Decimal
    historical_monthly_avg: Decimal
    existing_limit: Optional[Decimal] = None
    recommended_limit: Decimal
    recommended_share_pct: Decimal
    action: Literal["trim", "maintain", "set_cap"]
    rationale: str


class InvestmentBucketRecommendation(BaseModel):
    bucket_name: str
    vehicle_examples: str
    allocation_pct: Decimal
    monthly_amount: Decimal
    purpose: str


class SmartFinancialPlanResponse(BaseModel):
    period_month: str
    currency_code: str
    currency_symbol: str
    income_basis: Decimal
    income_source: str
    fixed_commitments_monthly: Decimal
    needs_recommended: Decimal
    needs_pct: Decimal
    wants_recommended: Decimal
    wants_pct: Decimal
    invest_recommended: Decimal
    invest_pct: Decimal
    recommended_daily_discretionary: Decimal
    emergency_fund_target: Decimal
    emergency_fund_current: Decimal
    emergency_coverage_months: Decimal
    headline: str
    coaching_notes: list[str]
    category_recommendations: list[RecommendedCategoryLimit]
    investment_allocations: list[InvestmentBucketRecommendation]


class ApplyBudgetRecommendationsRequest(BaseModel):
    period_month: str = Field(pattern=r"^\d{4}-\d{2}$")
    categories: Optional[list[str]] = None


class PendingActionPayload(BaseModel):
    action_type: Literal[
        "add_transaction",
        "create_savings_goal",
        "apply_recommended_budgets",
    ]
    summary: str
    data: dict


class AIMessageOut(BaseModel):
    id: str
    conversation_id: str
    role: Literal["user", "assistant", "tool"]
    content: str
    tool_name: Optional[str] = None
    tool_result: Optional[dict] = None
    requires_confirmation: bool = False
    confirmation_status: Optional[Literal["pending", "confirmed", "rejected"]] = None
    pending_action: Optional[PendingActionPayload] = None
    created_at: datetime


class AIChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    conversation_id: Optional[str] = None
    active_month: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}$")


class AIChatResponse(BaseModel):
    conversation_id: str
    user_message: AIMessageOut
    assistant_message: AIMessageOut
    data_mutated: bool = False

