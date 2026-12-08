from __future__ import annotations

import calendar
import json
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional

import psycopg
from psycopg.rows import dict_row

from app.repositories.base import FinanceRepository
from app.repositories.local_sqlite import DEFAULT_CATEGORIES, _next_occurrence_for_day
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
    PendingActionPayload,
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
from app.services.financial_engine import advance_commitment_due_date, q2


class PostgresFinanceRepository(FinanceRepository):
    """
    User-scoped PostgreSQL repository targeting the Supabase schema (`0001_initial_schema.sql`).
    Every query filters explicitly by `user_id` as defense-in-depth alongside RLS.
    """

    def __init__(self, database_url: str) -> None:
        self.database_url = database_url

    def _connect(self) -> psycopg.Connection:
        return psycopg.connect(self.database_url, row_factory=dict_row)

    def _row_to_profile(self, r: dict) -> ProfileOut:
        return ProfileOut(
            id=str(r["id"]),
            full_name=r.get("full_name") or "",
            currency_code=str(r["currency_code"]).strip(),
            currency_symbol=r["currency_symbol"],
            monthly_income_expected=r["monthly_income_expected"],
            salary_day=r["salary_day"],
            next_payday=r["next_payday"],
            starting_balance=Decimal(r["starting_balance"]),
            starting_balance_as_of=r["starting_balance_as_of"],
            monthly_savings_target=r["monthly_savings_target"],
            theme=r["theme"],
            onboarding_completed=bool(r["onboarding_completed"]),
            demo_mode_enabled=bool(r["demo_mode_enabled"]),
        )

    def _ensure_default_categories(self, conn: psycopg.Connection, user_id: str) -> None:
        row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM public.categories WHERE user_id = %s",
            (user_id,),
        ).fetchone()
        if row and row["cnt"] > 0:
            return
        for name, kind, color, icon in DEFAULT_CATEGORIES:
            conn.execute(
                """
                INSERT INTO public.categories (user_id, name, kind, color, icon, is_default)
                VALUES (%s, %s, %s, %s, %s, true)
                ON CONFLICT DO NOTHING
                """,
                (user_id, name, kind, color, icon),
            )

    def get_or_create_profile(self, user_id: str) -> ProfileOut:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM public.profiles WHERE id = %s", (user_id,)).fetchone()
            if row is None:
                conn.execute(
                    "INSERT INTO public.profiles (id) VALUES (%s) ON CONFLICT (id) DO NOTHING",
                    (user_id,),
                )
                row = conn.execute("SELECT * FROM public.profiles WHERE id = %s", (user_id,)).fetchone()
            self._ensure_default_categories(conn, user_id)
            conn.commit()
            assert row is not None
            return self._row_to_profile(row)

    def update_profile(self, user_id: str, data: ProfileUpdate) -> ProfileOut:
        self.get_or_create_profile(user_id)
        raw = data.model_dump(exclude_unset=True)
        if not raw:
            return self.get_or_create_profile(user_id)
        cols = ", ".join(f"{k} = %s" for k in raw.keys())
        vals = list(raw.values()) + [user_id]
        with self._connect() as conn:
            conn.execute(f"UPDATE public.profiles SET {cols} WHERE id = %s", vals)
            conn.commit()
        return self.get_or_create_profile(user_id)

    def complete_onboarding(self, user_id: str, payload: OnboardingPayload) -> ProfileOut:
        self.get_or_create_profile(user_id)
        today = date.today()
        as_of = payload.starting_balance_as_of or today
        next_payday = payload.next_payday
        if next_payday is None and payload.salary_day is not None:
            next_payday = _next_occurrence_for_day(payload.salary_day, today)

        with self._connect() as conn:
            conn.execute(
                """
                UPDATE public.profiles
                SET full_name = %s,
                    currency_code = %s,
                    currency_symbol = %s,
                    monthly_income_expected = %s,
                    salary_day = %s,
                    next_payday = %s,
                    starting_balance = %s,
                    starting_balance_as_of = %s,
                    monthly_savings_target = %s,
                    onboarding_completed = true,
                    demo_mode_enabled = false
                WHERE id = %s
                """,
                (
                    payload.full_name or "",
                    payload.currency_code,
                    payload.currency_symbol,
                    q2(payload.monthly_income_expected)
                    if payload.monthly_income_expected is not None
                    else None,
                    payload.salary_day,
                    next_payday,
                    q2(payload.starting_balance),
                    as_of,
                    q2(payload.monthly_savings_target)
                    if payload.monthly_savings_target is not None
                    else None,
                    user_id,
                ),
            )
            for cat in payload.categories:
                if cat.strip():
                    conn.execute(
                        """
                        INSERT INTO public.categories (user_id, name, kind, color, icon, is_default)
                        VALUES (%s, %s, 'expense', '#10B981', 'tag', false)
                        ON CONFLICT DO NOTHING
                        """,
                        (user_id, cat.strip()),
                    )
            for item in payload.commitments:
                due_date = _next_occurrence_for_day(item.due_day, today)
                conn.execute(
                    """
                    INSERT INTO public.commitments (
                        user_id, title, amount, currency_code, category_name,
                        due_day, next_due_date, frequency, status, reserve_in_safe_spend, is_demo
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, 'monthly', 'upcoming', true, false)
                    """,
                    (
                        user_id,
                        item.title.strip(),
                        q2(item.amount),
                        payload.currency_code,
                        item.category_name.strip(),
                        item.due_day,
                        due_date,
                    ),
                )
            conn.commit()
        return self.get_or_create_profile(user_id)

    def _seed_demo_if_empty(self, conn: psycopg.Connection, user_id: str) -> None:
        row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM public.transactions WHERE user_id = %s AND is_demo = true",
            (user_id,),
        ).fetchone()
        if row and row["cnt"] > 0:
            return
        today = date.today()
        month_start = date(today.year, today.month, 1)
        last_day = calendar.monthrange(today.year, today.month)[1]
        salary_tx_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO public.transactions (
                id, user_id, type, amount, currency_code, category_name,
                occurred_on, merchant, notes, source, is_demo
            ) VALUES
                (%s, %s, 'income', 52000.00, 'INR', 'Salary', %s, 'Employer Payroll', 'Monthly salary credited', 'salary', true),
                (gen_random_uuid(), %s, 'expense', 380.00, 'INR', 'Food & Dining', %s, 'Zomato', 'Dinner order', 'manual', true),
                (gen_random_uuid(), %s, 'expense', 1850.00, 'INR', 'Groceries', %s, 'Blinkit', 'Weekly groceries & staples', 'manual', true),
                (gen_random_uuid(), %s, 'expense', 1499.00, 'INR', 'Shopping', %s, 'Amazon India', 'Household essentials', 'manual', true),
                (gen_random_uuid(), %s, 'expense', 620.00, 'INR', 'Transport', %s, 'Uber / Metro', 'Weekly commute', 'manual', true),
                (gen_random_uuid(), %s, 'expense', 890.00, 'INR', 'Food & Dining', %s, 'Blue Tokai & Lunch', 'Coffee and team lunch', 'manual', true)
            """,
            (
                salary_tx_id,
                user_id,
                month_start,
                user_id,
                max(month_start, today - timedelta(days=1)),
                user_id,
                max(month_start, today - timedelta(days=2)),
                user_id,
                max(month_start, today - timedelta(days=3)),
                user_id,
                max(month_start, today - timedelta(days=4)),
                user_id,
                max(month_start, today - timedelta(days=5)),
            ),
        )
        conn.execute(
            """
            INSERT INTO public.income_records (
                user_id, source_name, expected_amount, amount, currency_code,
                received_date, status, is_recurring_salary, transaction_id, notes, is_demo
            ) VALUES (%s, 'Monthly Salary', 52000.00, 52000.00, 'INR', %s, 'received', true, %s, 'Primary salary', true)
            """,
            (user_id, month_start, salary_tx_id),
        )
        for cat, lim in (
            ("Food & Dining", Decimal("6000.00")),
            ("Groceries", Decimal("5500.00")),
            ("Transport", Decimal("3000.00")),
            ("Shopping", Decimal("4000.00")),
            ("Bills & Commitments", Decimal("18500.00")),
        ):
            conn.execute(
                """
                INSERT INTO public.budgets (
                    user_id, category_name, period_month, limit_amount,
                    currency_code, alert_threshold_pct, is_demo
                ) VALUES (%s, %s, %s, %s, 'INR', 80.00, true)
                ON CONFLICT DO NOTHING
                """,
                (user_id, cat, month_start, lim),
            )

        due_rent = min(today + timedelta(days=5), date(today.year, today.month, last_day))
        due_elec = min(today + timedelta(days=8), date(today.year, today.month, last_day))
        due_fiber = min(today + timedelta(days=11), date(today.year, today.month, last_day))
        for title, amt, dd, nd in (
            ("House Rent", Decimal("14500.00"), due_rent.day, due_rent),
            ("Electricity Bill", Decimal("1650.00"), due_elec.day, due_elec),
            ("Airtel Fiber & Mobile", Decimal("999.00"), due_fiber.day, due_fiber),
        ):
            conn.execute(
                """
                INSERT INTO public.commitments (
                    user_id, title, amount, currency_code, category_name,
                    due_day, next_due_date, frequency, status, reserve_in_safe_spend, is_demo
                ) VALUES (%s, %s, %s, 'INR', 'Bills & Commitments', %s, %s, 'monthly', 'upcoming', true, true)
                """,
                (user_id, title, amt, dd, nd),
            )

        goal_id = str(uuid.uuid4())
        target_dt = date(today.year + (1 if today.month > 6 else 0), ((today.month + 5) % 12) + 1, 28)
        conn.execute(
            """
            INSERT INTO public.savings_goals (
                id, user_id, name, target_amount, current_amount, currency_code,
                target_date, monthly_contribution_target, is_protected, status, notes, is_demo
            ) VALUES (%s, %s, 'Emergency Buffer (3 Months)', 100000.00, 10000.00, 'INR', %s, 10000.00, true, 'active', 'Protected liquid reserve', true)
            """,
            (goal_id, user_id, target_dt),
        )
        conn.execute(
            """
            INSERT INTO public.savings_contributions (
                user_id, goal_id, amount, contributed_on, allocation_type, notes, is_demo
            ) VALUES (%s, %s, 10000.00, %s, 'reserve', 'Monthly protected savings allocation', true)
            """,
            (user_id, goal_id, month_start + timedelta(days=1)),
        )

    def toggle_demo_mode(self, user_id: str, enabled: bool) -> ProfileOut:
        self.get_or_create_profile(user_id)
        with self._connect() as conn:
            if enabled:
                self._seed_demo_if_empty(conn, user_id)
            conn.execute(
                "UPDATE public.profiles SET demo_mode_enabled = %s WHERE id = %s",
                (enabled, user_id),
            )
            conn.commit()
        return self.get_or_create_profile(user_id)

    def reset_demo_data(self, user_id: str) -> None:
        with self._connect() as conn:
            for tbl in (
                "savings_contributions",
                "savings_goals",
                "commitments",
                "budgets",
                "income_records",
                "transactions",
            ):
                conn.execute(f"DELETE FROM public.{tbl} WHERE user_id = %s AND is_demo = true", (user_id,))
            self._seed_demo_if_empty(conn, user_id)
            conn.commit()

    def list_categories(self, user_id: str) -> list[CategoryOut]:
        self.get_or_create_profile(user_id)
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM public.categories WHERE user_id = %s AND is_archived = false ORDER BY is_default DESC, name ASC",
                (user_id,),
            ).fetchall()
            return [
                CategoryOut(
                    id=str(r["id"]),
                    name=r["name"],
                    kind=r["kind"],
                    color=r["color"],
                    icon=r["icon"],
                    is_default=bool(r["is_default"]),
                )
                for r in rows
            ]

    def create_category(self, user_id: str, data: CategoryCreate) -> CategoryOut:
        cleaned_name = data.name.strip()
        with self._connect() as conn:
            dup = conn.execute(
                "SELECT 1 FROM public.categories WHERE user_id = %s AND lower(btrim(name)) = lower(%s) AND kind = %s AND is_archived = false",
                (user_id, cleaned_name, data.kind),
            ).fetchone()
            if dup is not None:
                raise ValueError(f"Category '{cleaned_name}' ({data.kind}) already exists.")
            r = conn.execute(
                """
                INSERT INTO public.categories (user_id, name, kind, color, icon, is_default)
                VALUES (%s, %s, %s, %s, 'tag', false)
                RETURNING *
                """,
                (user_id, cleaned_name, data.kind, data.color),
            ).fetchone()
            conn.commit()
            assert r is not None
            return CategoryOut(
                id=str(r["id"]),
                name=r["name"],
                kind=r["kind"],
                color=r["color"],
                icon=r["icon"],
                is_default=False,
            )

    def _row_to_tx(self, r: dict) -> TransactionOut:
        return TransactionOut(
            id=str(r["id"]),
            type=r["type"],
            amount=Decimal(r["amount"]),
            currency_code=str(r["currency_code"]).strip(),
            category_id=str(r["category_id"]) if r.get("category_id") else None,
            category_name=r["category_name"],
            occurred_on=r["occurred_on"],
            merchant=r.get("merchant"),
            notes=r.get("notes"),
            source=r["source"],
            is_demo=bool(r["is_demo"]),
            created_at=r["created_at"],
        )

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
    ) -> list[TransactionOut]:
        clauses = ["user_id = %s", "is_demo = %s"]
        params: list[object] = [user_id, is_demo]
        if tx_type in ("income", "expense", "deduction"):
            clauses.append("type = %s")
            params.append(tx_type)
        if category_name:
            clauses.append("lower(category_name) = lower(%s)")
            params.append(category_name.strip())
        if month:
            clauses.append("to_char(occurred_on, 'YYYY-MM') = %s")
            params.append(month)
        if start_date:
            clauses.append("occurred_on >= %s")
            params.append(start_date)
        if end_date:
            clauses.append("occurred_on <= %s")
            params.append(end_date)
        if search:
            clauses.append("(coalesce(merchant, '') ILIKE %s OR coalesce(notes, '') ILIKE %s OR category_name ILIKE %s)")
            q = f"%{search.strip()}%"
            params.extend([q, q, q])
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM public.transactions WHERE {' AND '.join(clauses)} ORDER BY occurred_on DESC, created_at DESC",
                params,
            ).fetchall()
            return [self._row_to_tx(r) for r in rows]

    def create_transaction(
        self, user_id: str, data: TransactionCreate, *, is_demo: bool
    ) -> TransactionOut:
        profile = self.get_or_create_profile(user_id)
        with self._connect() as conn:
            r = conn.execute(
                """
                INSERT INTO public.transactions (
                    user_id, type, amount, currency_code, category_id, category_name,
                    occurred_on, merchant, notes, source, is_demo
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    user_id,
                    data.type,
                    q2(data.amount),
                    profile.currency_code,
                    data.category_id,
                    data.category_name.strip(),
                    data.occurred_on,
                    data.merchant.strip() if data.merchant else None,
                    data.notes.strip() if data.notes else None,
                    data.source,
                    is_demo,
                ),
            ).fetchone()
            conn.commit()
            assert r is not None
            return self._row_to_tx(r)

    def update_transaction(
        self, user_id: str, tx_id: str, data: TransactionUpdate, *, is_demo: bool
    ) -> Optional[TransactionOut]:
        raw = data.model_dump(exclude_unset=True)
        if not raw:
            with self._connect() as conn:
                r = conn.execute(
                    "SELECT * FROM public.transactions WHERE id = %s AND user_id = %s AND is_demo = %s",
                    (tx_id, user_id, is_demo),
                ).fetchone()
                return self._row_to_tx(r) if r else None
        cols = ", ".join(f"{k} = %s" for k in raw.keys())
        vals = list(raw.values()) + [tx_id, user_id, is_demo]
        with self._connect() as conn:
            r = conn.execute(
                f"UPDATE public.transactions SET {cols} WHERE id = %s AND user_id = %s AND is_demo = %s RETURNING *",
                vals,
            ).fetchone()
            conn.commit()
            return self._row_to_tx(r) if r else None

    def delete_transaction(self, user_id: str, tx_id: str, *, is_demo: bool) -> bool:
        with self._connect() as conn:
            linked_contribs = conn.execute(
                "SELECT id, goal_id, amount FROM public.savings_contributions WHERE transaction_id = %s AND user_id = %s AND is_demo = %s",
                (tx_id, user_id, is_demo),
            ).fetchall()
            cur = conn.execute(
                "DELETE FROM public.transactions WHERE id = %s AND user_id = %s AND is_demo = %s",
                (tx_id, user_id, is_demo),
            )
            if cur.rowcount <= 0:
                conn.commit()
                return False
            for sc in linked_contribs:
                goal_row = conn.execute(
                    "SELECT current_amount, target_amount, status FROM public.savings_goals WHERE id = %s AND user_id = %s",
                    (sc["goal_id"], user_id),
                ).fetchone()
                if goal_row:
                    rolled_back = max(
                        Decimal("0.00"),
                        q2(Decimal(goal_row["current_amount"]) - Decimal(sc["amount"])),
                    )
                    target_amt = Decimal(goal_row["target_amount"])
                    new_status = (
                        "active"
                        if goal_row["status"] == "completed" and rolled_back < target_amt
                        else goal_row["status"]
                    )
                    conn.execute(
                        "UPDATE public.savings_goals SET current_amount = %s, status = %s WHERE id = %s",
                        (rolled_back, new_status, sc["goal_id"]),
                    )
                conn.execute("DELETE FROM public.savings_contributions WHERE id = %s", (sc["id"],))
            conn.commit()
            return True

    def list_income_records(self, user_id: str, *, is_demo: bool) -> list[IncomeRecordOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM public.income_records WHERE user_id = %s AND is_demo = %s ORDER BY received_date DESC",
                (user_id, is_demo),
            ).fetchall()
            return [
                IncomeRecordOut(
                    id=str(r["id"]),
                    source_name=r["source_name"],
                    expected_amount=r["expected_amount"],
                    amount=Decimal(r["amount"]),
                    currency_code=str(r["currency_code"]).strip(),
                    received_date=r["received_date"],
                    status=r["status"],
                    is_recurring_salary=bool(r["is_recurring_salary"]),
                    transaction_id=str(r["transaction_id"]) if r.get("transaction_id") else None,
                    notes=r.get("notes"),
                    is_demo=bool(r["is_demo"]),
                )
                for r in rows
            ]

    def create_income_record(
        self, user_id: str, data: IncomeRecordCreate, *, is_demo: bool
    ) -> IncomeRecordOut:
        profile = self.get_or_create_profile(user_id)
        tx_id: Optional[str] = None
        amt = q2(data.amount)
        with self._connect() as conn:
            if data.record_transaction:
                tx_row = conn.execute(
                    """
                    INSERT INTO public.transactions (
                        user_id, type, amount, currency_code, category_name,
                        occurred_on, merchant, notes, source, is_demo
                    ) VALUES (%s, 'income', %s, %s, %s, %s, %s, %s, %s, %s)
                    RETURNING id
                    """,
                    (
                        user_id,
                        amt,
                        profile.currency_code,
                        "Salary" if data.is_recurring_salary else "Other Income",
                        data.received_date,
                        data.source_name.strip(),
                        data.notes.strip() if data.notes else None,
                        "salary" if data.is_recurring_salary else "manual",
                        is_demo,
                    ),
                ).fetchone()
                if tx_row:
                    tx_id = str(tx_row["id"])
            r = conn.execute(
                """
                INSERT INTO public.income_records (
                    user_id, source_name, expected_amount, amount, currency_code,
                    received_date, status, is_recurring_salary, transaction_id, notes, is_demo
                ) VALUES (%s, %s, %s, %s, %s, %s, 'received', %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    user_id,
                    data.source_name.strip(),
                    q2(data.expected_amount) if data.expected_amount is not None else None,
                    amt,
                    profile.currency_code,
                    data.received_date,
                    data.is_recurring_salary,
                    tx_id,
                    data.notes,
                    is_demo,
                ),
            ).fetchone()
            conn.commit()
            assert r is not None
            return IncomeRecordOut(
                id=str(r["id"]),
                source_name=r["source_name"],
                expected_amount=r["expected_amount"],
                amount=Decimal(r["amount"]),
                currency_code=str(r["currency_code"]).strip(),
                received_date=r["received_date"],
                status=r["status"],
                is_recurring_salary=bool(r["is_recurring_salary"]),
                transaction_id=str(r["transaction_id"]) if r.get("transaction_id") else None,
                notes=r.get("notes"),
                is_demo=bool(r["is_demo"]),
            )

    def _row_to_budget(self, r: dict) -> BudgetOut:
        return BudgetOut(
            id=str(r["id"]),
            category_name=r["category_name"],
            period_month=r["period_month"],
            limit_amount=Decimal(r["limit_amount"]),
            currency_code=str(r["currency_code"]).strip(),
            alert_threshold_pct=Decimal(r["alert_threshold_pct"]),
            notes=r.get("notes"),
            is_demo=bool(r["is_demo"]),
        )

    def list_budgets(
        self, user_id: str, *, is_demo: bool, month: Optional[str] = None
    ) -> list[BudgetOut]:
        clauses = ["user_id = %s", "is_demo = %s"]
        params: list[object] = [user_id, is_demo]
        if month:
            clauses.append("to_char(period_month, 'YYYY-MM') = %s")
            params.append(month)
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM public.budgets WHERE {' AND '.join(clauses)} ORDER BY category_name ASC",
                params,
            ).fetchall()
            return [self._row_to_budget(r) for r in rows]

    def create_budget(
        self, user_id: str, data: BudgetCreate, *, is_demo: bool
    ) -> BudgetOut:
        profile = self.get_or_create_profile(user_id)
        period_date = date.fromisoformat(f"{data.period_month}-01")
        with self._connect() as conn:
            r = conn.execute(
                """
                INSERT INTO public.budgets (
                    user_id, category_name, period_month, limit_amount,
                    currency_code, alert_threshold_pct, notes, is_demo
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (user_id, period_month, lower(btrim(category_name)), is_demo)
                DO UPDATE SET limit_amount = EXCLUDED.limit_amount,
                              alert_threshold_pct = EXCLUDED.alert_threshold_pct,
                              notes = EXCLUDED.notes
                RETURNING *
                """,
                (
                    user_id,
                    data.category_name.strip(),
                    period_date,
                    q2(data.limit_amount),
                    profile.currency_code,
                    q2(data.alert_threshold_pct),
                    data.notes,
                    is_demo,
                ),
            ).fetchone()
            conn.commit()
            assert r is not None
            return self._row_to_budget(r)

    def update_budget(
        self, user_id: str, budget_id: str, data: BudgetUpdate, *, is_demo: bool
    ) -> Optional[BudgetOut]:
        raw = data.model_dump(exclude_unset=True)
        if not raw:
            return None
        cols = ", ".join(f"{k} = %s" for k in raw.keys())
        vals = list(raw.values()) + [budget_id, user_id, is_demo]
        with self._connect() as conn:
            r = conn.execute(
                f"UPDATE public.budgets SET {cols} WHERE id = %s AND user_id = %s AND is_demo = %s RETURNING *",
                vals,
            ).fetchone()
            conn.commit()
            return self._row_to_budget(r) if r else None

    def delete_budget(self, user_id: str, budget_id: str, *, is_demo: bool) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM public.budgets WHERE id = %s AND user_id = %s AND is_demo = %s",
                (budget_id, user_id, is_demo),
            )
            conn.commit()
            return cur.rowcount > 0

    def _row_to_commitment(self, r: dict) -> CommitmentOut:
        return CommitmentOut(
            id=str(r["id"]),
            title=r["title"],
            amount=Decimal(r["amount"]),
            currency_code=str(r["currency_code"]).strip(),
            category_name=r["category_name"],
            due_day=r["due_day"],
            next_due_date=r["next_due_date"],
            frequency=r["frequency"],
            status=r["status"],
            last_paid_date=r.get("last_paid_date"),
            last_transaction_id=str(r["last_transaction_id"]) if r.get("last_transaction_id") else None,
            reserve_in_safe_spend=bool(r["reserve_in_safe_spend"]),
            notes=r.get("notes"),
            is_demo=bool(r["is_demo"]),
        )

    def list_commitments(self, user_id: str, *, is_demo: bool) -> list[CommitmentOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM public.commitments WHERE user_id = %s AND is_demo = %s ORDER BY status ASC, next_due_date ASC",
                (user_id, is_demo),
            ).fetchall()
            return [self._row_to_commitment(r) for r in rows]

    def create_commitment(
        self, user_id: str, data: CommitmentCreate, *, is_demo: bool
    ) -> CommitmentOut:
        profile = self.get_or_create_profile(user_id)
        with self._connect() as conn:
            r = conn.execute(
                """
                INSERT INTO public.commitments (
                    user_id, title, amount, currency_code, category_name,
                    due_day, next_due_date, frequency, status, reserve_in_safe_spend, notes, is_demo
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'upcoming', %s, %s, %s)
                RETURNING *
                """,
                (
                    user_id,
                    data.title.strip(),
                    q2(data.amount),
                    profile.currency_code,
                    data.category_name.strip(),
                    data.due_day,
                    data.next_due_date,
                    data.frequency,
                    data.reserve_in_safe_spend,
                    data.notes,
                    is_demo,
                ),
            ).fetchone()
            conn.commit()
            assert r is not None
            return self._row_to_commitment(r)

    def update_commitment(
        self, user_id: str, commitment_id: str, data: CommitmentUpdate, *, is_demo: bool
    ) -> Optional[CommitmentOut]:
        raw = data.model_dump(exclude_unset=True)
        if not raw:
            return None
        cols = ", ".join(f"{k} = %s" for k in raw.keys())
        vals = list(raw.values()) + [commitment_id, user_id, is_demo]
        with self._connect() as conn:
            r = conn.execute(
                f"UPDATE public.commitments SET {cols} WHERE id = %s AND user_id = %s AND is_demo = %s RETURNING *",
                vals,
            ).fetchone()
            conn.commit()
            return self._row_to_commitment(r) if r else None

    def pay_commitment(
        self, user_id: str, commitment_id: str, req: CommitmentPayRequest, *, is_demo: bool
    ) -> Optional[CommitmentOut]:
        profile = self.get_or_create_profile(user_id)
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM public.commitments WHERE id = %s AND user_id = %s AND is_demo = %s",
                (commitment_id, user_id, is_demo),
            ).fetchone()
            if not existing:
                return None
            c = self._row_to_commitment(existing)
            paid_on = req.paid_on or date.today()
            tx_id: Optional[str] = None
            if req.record_expense_transaction:
                tx_row = conn.execute(
                    """
                    INSERT INTO public.transactions (
                        user_id, type, amount, currency_code, category_name,
                        occurred_on, merchant, notes, source, is_demo
                    ) VALUES (%s, 'expense', %s, %s, %s, %s, %s, %s, 'commitment', %s)
                    RETURNING id
                    """,
                    (
                        user_id,
                        q2(c.amount),
                        profile.currency_code,
                        c.category_name,
                        paid_on,
                        c.title,
                        f"Commitment paid: {c.title}",
                        is_demo,
                    ),
                ).fetchone()
                if tx_row:
                    tx_id = str(tx_row["id"])
            new_status = "paid" if c.frequency == "one_time" else "upcoming"
            new_due = (
                c.next_due_date
                if c.frequency == "one_time"
                else advance_commitment_due_date(c.next_due_date, c.due_day, c.frequency)
            )
            r = conn.execute(
                """
                UPDATE public.commitments
                SET status = %s, next_due_date = %s, last_paid_date = %s, last_transaction_id = %s
                WHERE id = %s AND user_id = %s AND is_demo = %s
                RETURNING *
                """,
                (new_status, new_due, paid_on, tx_id, commitment_id, user_id, is_demo),
            ).fetchone()
            conn.commit()
            return self._row_to_commitment(r) if r else None

    def delete_commitment(self, user_id: str, commitment_id: str, *, is_demo: bool) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM public.commitments WHERE id = %s AND user_id = %s AND is_demo = %s",
                (commitment_id, user_id, is_demo),
            )
            conn.commit()
            return cur.rowcount > 0

    def _row_to_goal(self, r: dict) -> SavingsGoalOut:
        target = Decimal(r["target_amount"])
        current = Decimal(r["current_amount"])
        pct = min(Decimal("100.00"), q2((current / target) * Decimal("100.00"))) if target > 0 else Decimal("0.00")
        return SavingsGoalOut(
            id=str(r["id"]),
            name=r["name"],
            target_amount=target,
            current_amount=current,
            currency_code=str(r["currency_code"]).strip(),
            target_date=r.get("target_date"),
            monthly_contribution_target=r.get("monthly_contribution_target"),
            is_protected=bool(r["is_protected"]),
            status=r["status"],
            progress_pct=pct,
            notes=r.get("notes"),
            is_demo=bool(r["is_demo"]),
        )

    def list_savings_goals(self, user_id: str, *, is_demo: bool) -> list[SavingsGoalOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM public.savings_goals WHERE user_id = %s AND is_demo = %s ORDER BY created_at DESC",
                (user_id, is_demo),
            ).fetchall()
            return [self._row_to_goal(r) for r in rows]

    def create_savings_goal(
        self, user_id: str, data: SavingsGoalCreate, *, is_demo: bool
    ) -> SavingsGoalOut:
        profile = self.get_or_create_profile(user_id)
        status = "completed" if q2(data.current_amount) >= q2(data.target_amount) else "active"
        with self._connect() as conn:
            r = conn.execute(
                """
                INSERT INTO public.savings_goals (
                    user_id, name, target_amount, current_amount, currency_code,
                    target_date, monthly_contribution_target, is_protected, status, notes, is_demo
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    user_id,
                    data.name.strip(),
                    q2(data.target_amount),
                    q2(data.current_amount),
                    profile.currency_code,
                    data.target_date,
                    q2(data.monthly_contribution_target) if data.monthly_contribution_target is not None else None,
                    data.is_protected,
                    status,
                    data.notes,
                    is_demo,
                ),
            ).fetchone()
            conn.commit()
            assert r is not None
            return self._row_to_goal(r)

    def update_savings_goal(
        self, user_id: str, goal_id: str, data: SavingsGoalUpdate, *, is_demo: bool
    ) -> Optional[SavingsGoalOut]:
        raw = data.model_dump(exclude_unset=True)
        if not raw:
            return None
        cols = ", ".join(f"{k} = %s" for k in raw.keys())
        vals = list(raw.values()) + [goal_id, user_id, is_demo]
        with self._connect() as conn:
            r = conn.execute(
                f"UPDATE public.savings_goals SET {cols} WHERE id = %s AND user_id = %s AND is_demo = %s RETURNING *",
                vals,
            ).fetchone()
            conn.commit()
            return self._row_to_goal(r) if r else None

    def delete_savings_goal(self, user_id: str, goal_id: str, *, is_demo: bool) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM public.savings_goals WHERE id = %s AND user_id = %s AND is_demo = %s",
                (goal_id, user_id, is_demo),
            )
            conn.commit()
            return cur.rowcount > 0

    def list_savings_contributions(
        self, user_id: str, *, is_demo: bool
    ) -> list[SavingsContributionOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM public.savings_contributions WHERE user_id = %s AND is_demo = %s ORDER BY contributed_on DESC",
                (user_id, is_demo),
            ).fetchall()
            return [
                SavingsContributionOut(
                    id=str(r["id"]),
                    goal_id=str(r["goal_id"]),
                    amount=Decimal(r["amount"]),
                    contributed_on=r["contributed_on"],
                    allocation_type=r["allocation_type"],
                    transaction_id=str(r["transaction_id"]) if r.get("transaction_id") else None,
                    notes=r.get("notes"),
                    is_demo=bool(r["is_demo"]),
                )
                for r in rows
            ]

    def create_savings_contribution(
        self, user_id: str, data: SavingsContributionCreate, *, is_demo: bool
    ) -> Optional[SavingsContributionOut]:
        profile = self.get_or_create_profile(user_id)
        amt = q2(data.amount)
        with self._connect() as conn:
            goal = conn.execute(
                "SELECT * FROM public.savings_goals WHERE id = %s AND user_id = %s AND is_demo = %s",
                (data.goal_id, user_id, is_demo),
            ).fetchone()
            if not goal:
                return None
            tx_id: Optional[str] = None
            if data.allocation_type == "external_transfer":
                tx_row = conn.execute(
                    """
                    INSERT INTO public.transactions (
                        user_id, type, amount, currency_code, category_name,
                        occurred_on, merchant, notes, source, is_demo
                    ) VALUES (%s, 'expense', %s, %s, 'Savings Transfer', %s, %s, %s, 'savings_transfer', %s)
                    RETURNING id
                    """,
                    (
                        user_id,
                        amt,
                        profile.currency_code,
                        data.contributed_on,
                        goal["name"],
                        data.notes or f"External transfer to {goal['name']}",
                        is_demo,
                    ),
                ).fetchone()
                if tx_row:
                    tx_id = str(tx_row["id"])
            new_cur = q2(Decimal(goal["current_amount"]) + amt)
            new_status = "completed" if new_cur >= Decimal(goal["target_amount"]) else goal["status"]
            r = conn.execute(
                """
                INSERT INTO public.savings_contributions (
                    user_id, goal_id, amount, contributed_on, allocation_type,
                    transaction_id, notes, is_demo
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    user_id,
                    data.goal_id,
                    amt,
                    data.contributed_on,
                    data.allocation_type,
                    tx_id,
                    data.notes,
                    is_demo,
                ),
            ).fetchone()
            conn.execute(
                "UPDATE public.savings_goals SET current_amount = %s, status = %s WHERE id = %s",
                (new_cur, new_status, data.goal_id),
            )
            conn.commit()
            assert r is not None
            return SavingsContributionOut(
                id=str(r["id"]),
                goal_id=str(r["goal_id"]),
                amount=Decimal(r["amount"]),
                contributed_on=r["contributed_on"],
                allocation_type=r["allocation_type"],
                transaction_id=str(r["transaction_id"]) if r.get("transaction_id") else None,
                notes=r.get("notes"),
                is_demo=bool(r["is_demo"]),
            )

    def list_ai_conversations(self, user_id: str) -> list[AIConversationOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM public.ai_conversations WHERE user_id = %s ORDER BY updated_at DESC",
                (user_id,),
            ).fetchall()
            return [
                AIConversationOut(
                    id=str(r["id"]),
                    title=r["title"],
                    updated_at=r["updated_at"],
                )
                for r in rows
            ]

    def create_ai_conversation(self, user_id: str, title: str) -> AIConversationOut:
        with self._connect() as conn:
            r = conn.execute(
                "INSERT INTO public.ai_conversations (user_id, title) VALUES (%s, %s) RETURNING *",
                (user_id, title[:150]),
            ).fetchone()
            conn.commit()
            assert r is not None
            return AIConversationOut(id=str(r["id"]), title=r["title"], updated_at=r["updated_at"])

    def _row_to_ai_msg(self, r: dict) -> AIMessageOut:
        tool_calls_data = r.get("tool_calls")
        pending = None
        if isinstance(tool_calls_data, dict) and "pending_action" in tool_calls_data:
            pending = PendingActionPayload(**tool_calls_data["pending_action"])
        return AIMessageOut(
            id=str(r["id"]),
            conversation_id=str(r["conversation_id"]),
            role=r["role"],
            content=r["content"],
            tool_name=r.get("tool_name"),
            tool_result=r.get("tool_result"),
            requires_confirmation=bool(r["requires_confirmation"]),
            confirmation_status=r.get("confirmation_status"),
            pending_action=pending,
            created_at=r["created_at"],
        )

    def list_ai_messages(self, user_id: str, conversation_id: str) -> list[AIMessageOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM public.ai_messages WHERE user_id = %s AND conversation_id = %s ORDER BY created_at ASC",
                (user_id, conversation_id),
            ).fetchall()
            return [self._row_to_ai_msg(r) for r in rows]

    def get_ai_message(self, user_id: str, message_id: str) -> Optional[AIMessageOut]:
        with self._connect() as conn:
            r = conn.execute(
                "SELECT * FROM public.ai_messages WHERE user_id = %s AND id = %s",
                (user_id, message_id),
            ).fetchone()
            return self._row_to_ai_msg(r) if r else None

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
    ) -> AIMessageOut:
        tc = {"pending_action": pending_action} if pending_action is not None else None
        with self._connect() as conn:
            r = conn.execute(
                """
                INSERT INTO public.ai_messages (
                    conversation_id, user_id, role, content, tool_calls, tool_name,
                    tool_result, requires_confirmation, confirmation_status
                ) VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s::jsonb, %s, %s)
                RETURNING *
                """,
                (
                    conversation_id,
                    user_id,
                    role,
                    content,
                    json.dumps(tc) if tc is not None else None,
                    tool_name,
                    json.dumps(tool_result) if tool_result is not None else None,
                    requires_confirmation,
                    confirmation_status,
                ),
            ).fetchone()
            conn.execute(
                "UPDATE public.ai_conversations SET updated_at = now() WHERE id = %s AND user_id = %s",
                (conversation_id, user_id),
            )
            conn.commit()
            assert r is not None
            return self._row_to_ai_msg(r)

    def update_ai_message_confirmation(
        self, user_id: str, message_id: str, status: str
    ) -> Optional[AIMessageOut]:
        with self._connect() as conn:
            r = conn.execute(
                "UPDATE public.ai_messages SET confirmation_status = %s WHERE id = %s AND user_id = %s RETURNING *",
                (status, message_id, user_id),
            ).fetchone()
            conn.commit()
            return self._row_to_ai_msg(r) if r else None

