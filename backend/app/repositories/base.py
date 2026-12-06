from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import date
from typing import Optional

from app.schemas.finance import (
    AIConversationOut,
    AIMessageOut,
    BudgetCreate,
    BudgetOut,
    BudgetUpdate,
    CategoryCreate,
    CategoryOut,
    CommitmentCreate,
    CommitmentOut,
    CommitmentPayRequest,
    CommitmentUpdate,
    IncomeRecordCreate,
    IncomeRecordOut,
    OnboardingPayload,
    ProfileOut,
    ProfileUpdate,
    SavingsContributionCreate,
    SavingsContributionOut,
    SavingsGoalCreate,
    SavingsGoalOut,
    SavingsGoalUpdate,
    TransactionCreate,
    TransactionOut,
    TransactionUpdate,
)


class FinanceRepository(ABC):
    """Abstract persistence contract for user-scoped financial data."""

    @abstractmethod
    def get_or_create_profile(self, user_id: str) -> ProfileOut: ...

    @abstractmethod
    def update_profile(self, user_id: str, data: ProfileUpdate) -> ProfileOut: ...

    @abstractmethod
    def complete_onboarding(self, user_id: str, payload: OnboardingPayload) -> ProfileOut: ...

    @abstractmethod
    def toggle_demo_mode(self, user_id: str, enabled: bool) -> ProfileOut: ...

    @abstractmethod
    def reset_demo_data(self, user_id: str) -> None: ...

    @abstractmethod
    def list_categories(self, user_id: str) -> list[CategoryOut]: ...

    @abstractmethod
    def create_category(self, user_id: str, data: CategoryCreate) -> CategoryOut: ...

    @abstractmethod
    def list_transactions(
        self,
        user_id: str,
        *,
        is_demo: bool,
        search: Optional[str] = None,
        tx_type: Optional[str] = None,
        category_name: Optional[str] = None,
        month: Optional[str] = None,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> list[TransactionOut]: ...

    @abstractmethod
    def create_transaction(
        self, user_id: str, data: TransactionCreate, *, is_demo: bool
    ) -> TransactionOut: ...

    @abstractmethod
    def update_transaction(
        self, user_id: str, tx_id: str, data: TransactionUpdate, *, is_demo: bool
    ) -> Optional[TransactionOut]: ...

    @abstractmethod
    def delete_transaction(self, user_id: str, tx_id: str, *, is_demo: bool) -> bool: ...

    @abstractmethod
    def list_income_records(self, user_id: str, *, is_demo: bool) -> list[IncomeRecordOut]: ...

    @abstractmethod
    def create_income_record(
        self, user_id: str, data: IncomeRecordCreate, *, is_demo: bool
    ) -> IncomeRecordOut: ...

    @abstractmethod
    def list_budgets(
        self, user_id: str, *, is_demo: bool, month: Optional[str] = None
    ) -> list[BudgetOut]: ...

    @abstractmethod
    def create_budget(
        self, user_id: str, data: BudgetCreate, *, is_demo: bool
    ) -> BudgetOut: ...

    @abstractmethod
    def update_budget(
        self, user_id: str, budget_id: str, data: BudgetUpdate, *, is_demo: bool
    ) -> Optional[BudgetOut]: ...

    @abstractmethod
    def delete_budget(self, user_id: str, budget_id: str, *, is_demo: bool) -> bool: ...

    @abstractmethod
    def list_commitments(self, user_id: str, *, is_demo: bool) -> list[CommitmentOut]: ...

    @abstractmethod
    def create_commitment(
        self, user_id: str, data: CommitmentCreate, *, is_demo: bool
    ) -> CommitmentOut: ...

    @abstractmethod
    def update_commitment(
        self, user_id: str, commitment_id: str, data: CommitmentUpdate, *, is_demo: bool
    ) -> Optional[CommitmentOut]: ...

    @abstractmethod
    def pay_commitment(
        self, user_id: str, commitment_id: str, req: CommitmentPayRequest, *, is_demo: bool
    ) -> Optional[CommitmentOut]: ...

    @abstractmethod
    def delete_commitment(self, user_id: str, commitment_id: str, *, is_demo: bool) -> bool: ...

    @abstractmethod
    def list_savings_goals(self, user_id: str, *, is_demo: bool) -> list[SavingsGoalOut]: ...

    @abstractmethod
    def create_savings_goal(
        self, user_id: str, data: SavingsGoalCreate, *, is_demo: bool
    ) -> SavingsGoalOut: ...

    @abstractmethod
    def update_savings_goal(
        self, user_id: str, goal_id: str, data: SavingsGoalUpdate, *, is_demo: bool
    ) -> Optional[SavingsGoalOut]: ...

    @abstractmethod
    def delete_savings_goal(self, user_id: str, goal_id: str, *, is_demo: bool) -> bool: ...

    @abstractmethod
    def list_savings_contributions(
        self, user_id: str, *, is_demo: bool
    ) -> list[SavingsContributionOut]: ...

    @abstractmethod
    def create_savings_contribution(
        self, user_id: str, data: SavingsContributionCreate, *, is_demo: bool
    ) -> Optional[SavingsContributionOut]: ...

    @abstractmethod
    def list_ai_conversations(self, user_id: str) -> list[AIConversationOut]: ...

    @abstractmethod
    def create_ai_conversation(self, user_id: str, title: str) -> AIConversationOut: ...

    @abstractmethod
    def list_ai_messages(self, user_id: str, conversation_id: str) -> list[AIMessageOut]: ...

    @abstractmethod
    def get_ai_message(self, user_id: str, message_id: str) -> Optional[AIMessageOut]: ...

    @abstractmethod
    def add_ai_message(
        self,
        user_id: str,
        conversation_id: str,
        *,
        role: str,
        content: str,
        tool_name: Optional[str] = None,
        tool_result: Optional[dict] = None,
        requires_confirmation: bool = False,
        confirmation_status: Optional[str] = None,
        pending_action: Optional[dict] = None,
    ) -> AIMessageOut: ...

    @abstractmethod
    def update_ai_message_confirmation(
        self, user_id: str, message_id: str, status: str
    ) -> Optional[AIMessageOut]: ...

