from __future__ import annotations

import calendar
import json
import sqlite3
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Optional

from app.repositories.base import FinanceRepository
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

DEFAULT_CATEGORIES: list[tuple[str, str, str, str]] = [
    ("Salary", "income", "#10B981", "wallet"),
    ("Other Income", "income", "#34D399", "plus-circle"),
    ("Food", "expense", "#EC4899", "utensils"),
    ("Travel", "expense", "#8B5CF6", "car"),
    ("Shopping", "expense", "#6366F1", "shopping-bag"),
    ("Bills", "expense", "#F59E0B", "receipt"),
    ("Rent", "expense", "#0EA5E9", "home"),
    ("Healthcare", "expense", "#14B8A6", "heart-pulse"),
    ("Subscriptions", "expense", "#A855F7", "repeat"),
    ("Loan Repayment", "expense", "#EF4444", "landmark"),
    ("Bank Charges", "expense", "#64748B", "credit-card"),
    ("Other", "both", "#64748B", "circle-dot"),
]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_date(val: Optional[str]) -> Optional[date]:
    if not val:
        return None
    return date.fromisoformat(val[:10])


def _parse_dt(val: str) -> datetime:
    return datetime.fromisoformat(val)


def _next_occurrence_for_day(day: int, ref: date) -> date:
    last_cur = calendar.monthrange(ref.year, ref.month)[1]
    candidate = date(ref.year, ref.month, min(max(day, 1), last_cur))
    if candidate >= ref:
        return candidate
    ny = ref.year + (1 if ref.month == 12 else 0)
    nm = 1 if ref.month == 12 else ref.month + 1
    last_next = calendar.monthrange(ny, nm)[1]
    return date(ny, nm, min(max(day, 1), last_next))


class LocalSQLiteRepository(FinanceRepository):
    """
    Exact-decimal SQLite persistence for local single-user mode when PostgreSQL/Supabase
    credentials are not yet configured. Keeps `is_demo` strictly separated from real data.
    """

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS profiles (
                    id TEXT PRIMARY KEY,
                    full_name TEXT NOT NULL DEFAULT '',
                    currency_code TEXT NOT NULL DEFAULT 'INR',
                    currency_symbol TEXT NOT NULL DEFAULT '₹',
                    monthly_income_expected TEXT,
                    salary_day INTEGER,
                    next_payday TEXT,
                    starting_balance TEXT NOT NULL DEFAULT '0.00',
                    starting_balance_as_of TEXT,
                    monthly_savings_target TEXT,
                    theme TEXT NOT NULL DEFAULT 'dark',
                    onboarding_completed INTEGER NOT NULL DEFAULT 0,
                    demo_mode_enabled INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS categories (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'expense',
                    color TEXT,
                    icon TEXT,
                    is_default INTEGER NOT NULL DEFAULT 0,
                    is_archived INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS transactions (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    type TEXT NOT NULL,
                    amount TEXT NOT NULL,
                    currency_code TEXT NOT NULL DEFAULT 'INR',
                    category_id TEXT,
                    category_name TEXT NOT NULL DEFAULT 'General',
                    occurred_on TEXT NOT NULL,
                    merchant TEXT,
                    notes TEXT,
                    source TEXT NOT NULL DEFAULT 'manual',
                    is_demo INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS income_records (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    source_name TEXT NOT NULL,
                    expected_amount TEXT,
                    amount TEXT NOT NULL,
                    currency_code TEXT NOT NULL DEFAULT 'INR',
                    received_date TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'received',
                    is_recurring_salary INTEGER NOT NULL DEFAULT 1,
                    transaction_id TEXT,
                    notes TEXT,
                    is_demo INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS budgets (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    category_name TEXT NOT NULL,
                    period_month TEXT NOT NULL,
                    limit_amount TEXT NOT NULL,
                    currency_code TEXT NOT NULL DEFAULT 'INR',
                    alert_threshold_pct TEXT NOT NULL DEFAULT '80.00',
                    notes TEXT,
                    is_demo INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS commitments (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    amount TEXT NOT NULL,
                    currency_code TEXT NOT NULL DEFAULT 'INR',
                    category_name TEXT NOT NULL DEFAULT 'Bills & Commitments',
                    due_day INTEGER NOT NULL,
                    next_due_date TEXT NOT NULL,
                    frequency TEXT NOT NULL DEFAULT 'monthly',
                    status TEXT NOT NULL DEFAULT 'upcoming',
                    last_paid_date TEXT,
                    last_transaction_id TEXT,
                    reserve_in_safe_spend INTEGER NOT NULL DEFAULT 1,
                    notes TEXT,
                    is_demo INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS savings_goals (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    target_amount TEXT NOT NULL,
                    current_amount TEXT NOT NULL DEFAULT '0.00',
                    currency_code TEXT NOT NULL DEFAULT 'INR',
                    target_date TEXT,
                    monthly_contribution_target TEXT,
                    is_protected INTEGER NOT NULL DEFAULT 1,
                    status TEXT NOT NULL DEFAULT 'active',
                    notes TEXT,
                    is_demo INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS savings_contributions (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    goal_id TEXT NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
                    amount TEXT NOT NULL,
                    contributed_on TEXT NOT NULL,
                    allocation_type TEXT NOT NULL DEFAULT 'reserve',
                    transaction_id TEXT,
                    notes TEXT,
                    is_demo INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS ai_conversations (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS ai_messages (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
                    user_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    tool_name TEXT,
                    tool_result TEXT,
                    requires_confirmation INTEGER NOT NULL DEFAULT 0,
                    confirmation_status TEXT,
                    pending_action TEXT,
                    created_at TEXT NOT NULL
                );
                """
            )

    def _row_to_profile(self, row: sqlite3.Row) -> ProfileOut:
        return ProfileOut(
            id=row["id"],
            full_name=row["full_name"] or "",
            currency_code=row["currency_code"],
            currency_symbol=row["currency_symbol"],
            monthly_income_expected=(
                Decimal(row["monthly_income_expected"])
                if row["monthly_income_expected"] is not None
                else None
            ),
            salary_day=row["salary_day"],
            next_payday=_parse_date(row["next_payday"]),
            starting_balance=Decimal(row["starting_balance"]),
            starting_balance_as_of=_parse_date(row["starting_balance_as_of"]),
            monthly_savings_target=(
                Decimal(row["monthly_savings_target"])
                if row["monthly_savings_target"] is not None
                else None
            ),
            theme=row["theme"],
            onboarding_completed=bool(row["onboarding_completed"]),
            demo_mode_enabled=bool(row["demo_mode_enabled"]),
        )

    def _ensure_default_categories(self, conn: sqlite3.Connection, user_id: str) -> None:
        existing_rows = conn.execute(
            "SELECT lower(name) AS lname FROM categories WHERE user_id = ?", (user_id,)
        ).fetchall()
        existing_names = {r["lname"] for r in existing_rows}
        now = _now_iso()
        for name, kind, color, icon in DEFAULT_CATEGORIES:
            if name.lower() not in existing_names:
                conn.execute(
                    """
                    INSERT INTO categories (id, user_id, name, kind, color, icon, is_default, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
                    """,
                    (str(uuid.uuid4()), user_id, name, kind, color, icon, now),
                )

    def get_or_create_profile(self, user_id: str) -> ProfileOut:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM profiles WHERE id = ?", (user_id,)).fetchone()
            if row is None:
                now = _now_iso()
                conn.execute(
                    """
                    INSERT INTO profiles (id, full_name, currency_code, currency_symbol, starting_balance, theme, onboarding_completed, demo_mode_enabled, created_at, updated_at)
                    VALUES (?, '', 'INR', '₹', '0.00', 'dark', 0, 0, ?, ?)
                    """,
                    (user_id, now, now),
                )
                self._ensure_default_categories(conn, user_id)
                row = conn.execute("SELECT * FROM profiles WHERE id = ?", (user_id,)).fetchone()
            else:
                self._ensure_default_categories(conn, user_id)
            return self._row_to_profile(row)

    def update_profile(self, user_id: str, data: ProfileUpdate) -> ProfileOut:
        self.get_or_create_profile(user_id)
        updates: dict[str, object] = {}
        raw = data.model_dump(exclude_unset=True)
        for key, val in raw.items():
            if key in ("monthly_income_expected", "starting_balance", "monthly_savings_target"):
                updates[key] = str(q2(val)) if val is not None else None
            elif key in ("next_payday", "starting_balance_as_of"):
                updates[key] = val.isoformat() if val is not None else None
            elif key in ("onboarding_completed", "demo_mode_enabled"):
                updates[key] = int(bool(val))
            else:
                updates[key] = val

        if updates:
            updates["updated_at"] = _now_iso()
            cols = ", ".join(f"{k} = ?" for k in updates.keys())
            vals = list(updates.values()) + [user_id]
            with self._connect() as conn:
                conn.execute(f"UPDATE profiles SET {cols} WHERE id = ?", vals)
        return self.get_or_create_profile(user_id)

    def complete_onboarding(self, user_id: str, payload: OnboardingPayload) -> ProfileOut:
        self.get_or_create_profile(user_id)
        today = date.today()
        as_of = payload.starting_balance_as_of or today
        next_payday = payload.next_payday
        if next_payday is None and payload.salary_day is not None:
            next_payday = _next_occurrence_for_day(payload.salary_day, today)

        with self._connect() as conn:
            now = _now_iso()
            conn.execute(
                """
                UPDATE profiles
                SET full_name = ?,
                    currency_code = ?,
                    currency_symbol = ?,
                    monthly_income_expected = ?,
                    salary_day = ?,
                    next_payday = ?,
                    starting_balance = ?,
                    starting_balance_as_of = ?,
                    monthly_savings_target = ?,
                    onboarding_completed = 1,
                    demo_mode_enabled = 0,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    payload.full_name or "",
                    payload.currency_code,
                    payload.currency_symbol,
                    str(q2(payload.monthly_income_expected))
                    if payload.monthly_income_expected is not None
                    else None,
                    payload.salary_day,
                    next_payday.isoformat() if next_payday else None,
                    str(q2(payload.starting_balance)),
                    as_of.isoformat(),
                    str(q2(payload.monthly_savings_target))
                    if payload.monthly_savings_target is not None
                    else None,
                    now,
                    user_id,
                ),
            )

            for cat_name in payload.categories:
                cleaned = cat_name.strip()
                if not cleaned:
                    continue
                exists = conn.execute(
                    "SELECT 1 FROM categories WHERE user_id = ? AND lower(name) = lower(?)",
                    (user_id, cleaned),
                ).fetchone()
                if not exists:
                    conn.execute(
                        """
                        INSERT INTO categories (id, user_id, name, kind, color, icon, is_default, created_at)
                        VALUES (?, ?, ?, 'expense', '#10B981', 'tag', 0, ?)
                        """,
                        (str(uuid.uuid4()), user_id, cleaned, now),
                    )

            for item in payload.commitments:
                due_date = _next_occurrence_for_day(item.due_day, today)
                conn.execute(
                    """
                    INSERT INTO commitments (
                        id, user_id, title, amount, currency_code, category_name,
                        due_day, next_due_date, frequency, status, reserve_in_safe_spend, is_demo, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'monthly', 'upcoming', 1, 0, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        user_id,
                        item.title.strip(),
                        str(q2(item.amount)),
                        payload.currency_code,
                        item.category_name.strip(),
                        item.due_day,
                        due_date.isoformat(),
                        now,
                    ),
                )

        return self.get_or_create_profile(user_id)

    def _seed_demo_if_empty(self, conn: sqlite3.Connection, user_id: str) -> None:
        existing = conn.execute(
            "SELECT COUNT(*) FROM transactions WHERE user_id = ? AND is_demo = 1",
            (user_id,),
        ).fetchone()[0]
        if existing > 0:
            return

        today = date.today()
        month_start = date(today.year, today.month, 1)
        last_day = calendar.monthrange(today.year, today.month)[1]
        ny = today.year + (1 if today.month == 12 else 0)
        nm = 1 if today.month == 12 else today.month + 1
        next_payday = date(ny, nm, 1)
        now = _now_iso()

        # Demo profile metadata is only used via explicit demo snapshot / profile fields if needed,
        # while keeping real starting_balance untouched; wait - we store demo profile defaults cleanly
        # only if user hasn't set their own, or we return demo profile overlay in service layer!
        # Let's insert realistic Indian INR demo transactions, commitments, budgets, and savings goal.
        salary_tx_id = str(uuid.uuid4())
        demo_txs = [
            (salary_tx_id, "income", "52000.00", "Salary", month_start.isoformat(), "Employer Payroll", "Monthly salary credited", "salary"),
            (str(uuid.uuid4()), "expense", "380.00", "Food & Dining", max(month_start, today - timedelta(days=1)).isoformat(), "Zomato", "Dinner order", "manual"),
            (str(uuid.uuid4()), "expense", "1850.00", "Groceries", max(month_start, today - timedelta(days=2)).isoformat(), "Blinkit", "Weekly groceries & staples", "manual"),
            (str(uuid.uuid4()), "expense", "1499.00", "Shopping", max(month_start, today - timedelta(days=3)).isoformat(), "Amazon India", "Household essentials", "manual"),
            (str(uuid.uuid4()), "expense", "620.00", "Transport", max(month_start, today - timedelta(days=4)).isoformat(), "Uber / Metro", "Weekly commute", "manual"),
            (str(uuid.uuid4()), "expense", "890.00", "Food & Dining", max(month_start, today - timedelta(days=5)).isoformat(), "Blue Tokai & Lunch", "Coffee and team lunch", "manual"),
        ]
        for tx_id, tx_type, amt, cat, dt, merch, notes, src in demo_txs:
            conn.execute(
                """
                INSERT INTO transactions (
                    id, user_id, type, amount, currency_code, category_name,
                    occurred_on, merchant, notes, source, is_demo, created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'INR', ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (tx_id, user_id, tx_type, amt, cat, dt, merch, notes, src, now, now),
            )

        conn.execute(
            """
            INSERT INTO income_records (
                id, user_id, source_name, expected_amount, amount, currency_code,
                received_date, status, is_recurring_salary, transaction_id, notes, is_demo, created_at
            ) VALUES (?, ?, 'Monthly Salary', '52000.00', '52000.00', 'INR', ?, 'received', 1, ?, 'Primary salary', 1, ?)
            """,
            (str(uuid.uuid4()), user_id, month_start.isoformat(), salary_tx_id, now),
        )

        demo_budgets = [
            ("Food & Dining", "6000.00"),
            ("Groceries", "5500.00"),
            ("Transport", "3000.00"),
            ("Shopping", "4000.00"),
            ("Bills & Commitments", "18500.00"),
        ]
        for cat, lim in demo_budgets:
            conn.execute(
                """
                INSERT INTO budgets (
                    id, user_id, category_name, period_month, limit_amount,
                    currency_code, alert_threshold_pct, is_demo, created_at
                ) VALUES (?, ?, ?, ?, ?, 'INR', '80.00', 1, ?)
                """,
                (str(uuid.uuid4()), user_id, cat, month_start.isoformat(), lim, now),
            )

        due_rent = min(today + timedelta(days=5), date(today.year, today.month, last_day))
        due_elec = min(today + timedelta(days=8), date(today.year, today.month, last_day))
        due_fiber = min(today + timedelta(days=11), date(today.year, today.month, last_day))
        demo_commitments = [
            ("House Rent", "14500.00", due_rent.day, due_rent.isoformat()),
            ("Electricity Bill", "1650.00", due_elec.day, due_elec.isoformat()),
            ("Airtel Fiber & Mobile", "999.00", due_fiber.day, due_fiber.isoformat()),
        ]
        for title, amt, dd, nd in demo_commitments:
            conn.execute(
                """
                INSERT INTO commitments (
                    id, user_id, title, amount, currency_code, category_name,
                    due_day, next_due_date, frequency, status, reserve_in_safe_spend, is_demo, created_at
                ) VALUES (?, ?, ?, ?, 'INR', 'Bills & Commitments', ?, ?, 'monthly', 'upcoming', 1, 1, ?)
                """,
                (str(uuid.uuid4()), user_id, title, amt, dd, nd, now),
            )

        goal_id = str(uuid.uuid4())
        target_dt = date(today.year + (1 if today.month > 6 else 0), ((today.month + 5) % 12) + 1, 28)
        conn.execute(
            """
            INSERT INTO savings_goals (
                id, user_id, name, target_amount, current_amount, currency_code,
                target_date, monthly_contribution_target, is_protected, status, notes, is_demo, created_at
            ) VALUES (?, ?, 'Emergency Buffer (3 Months)', '100000.00', '10000.00', 'INR', ?, '10000.00', 1, 'active', 'Protected liquid reserve', 1, ?)
            """,
            (goal_id, user_id, target_dt.isoformat(), now),
        )
        conn.execute(
            """
            INSERT INTO savings_contributions (
                id, user_id, goal_id, amount, contributed_on, allocation_type, notes, is_demo, created_at
            ) VALUES (?, ?, ?, '10000.00', ?, 'reserve', 'Monthly protected savings allocation', 1, ?)
            """,
            (str(uuid.uuid4()), user_id, goal_id, (month_start + timedelta(days=1)).isoformat(), now),
        )
        _ = next_payday

    def toggle_demo_mode(self, user_id: str, enabled: bool) -> ProfileOut:
        self.get_or_create_profile(user_id)
        with self._connect() as conn:
            if enabled:
                self._seed_demo_if_empty(conn, user_id)
            conn.execute(
                "UPDATE profiles SET demo_mode_enabled = ?, updated_at = ? WHERE id = ?",
                (int(enabled), _now_iso(), user_id),
            )
        return self.get_or_create_profile(user_id)

    def reset_demo_data(self, user_id: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM savings_contributions WHERE user_id = ? AND is_demo = 1", (user_id,))
            conn.execute("DELETE FROM savings_goals WHERE user_id = ? AND is_demo = 1", (user_id,))
            conn.execute("DELETE FROM commitments WHERE user_id = ? AND is_demo = 1", (user_id,))
            conn.execute("DELETE FROM budgets WHERE user_id = ? AND is_demo = 1", (user_id,))
            conn.execute("DELETE FROM income_records WHERE user_id = ? AND is_demo = 1", (user_id,))
            conn.execute("DELETE FROM transactions WHERE user_id = ? AND is_demo = 1", (user_id,))
            self._seed_demo_if_empty(conn, user_id)

    def list_categories(self, user_id: str) -> list[CategoryOut]:
        self.get_or_create_profile(user_id)
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM categories WHERE user_id = ? AND is_archived = 0 ORDER BY is_default DESC, name ASC",
                (user_id,),
            ).fetchall()
            return [
                CategoryOut(
                    id=r["id"],
                    name=r["name"],
                    kind=r["kind"],
                    color=r["color"],
                    icon=r["icon"],
                    is_default=bool(r["is_default"]),
                )
                for r in rows
            ]

    def create_category(self, user_id: str, data: CategoryCreate) -> CategoryOut:
        self.get_or_create_profile(user_id)
        cleaned_name = data.name.strip()
        cat_id = str(uuid.uuid4())
        now = _now_iso()
        with self._connect() as conn:
            dup = conn.execute(
                "SELECT 1 FROM categories WHERE user_id = ? AND lower(trim(name)) = lower(?) AND kind = ? AND is_archived = 0",
                (user_id, cleaned_name, data.kind),
            ).fetchone()
            if dup is not None:
                raise ValueError(f"Category '{cleaned_name}' ({data.kind}) already exists.")
            conn.execute(
                """
                INSERT INTO categories (id, user_id, name, kind, color, icon, is_default, created_at)
                VALUES (?, ?, ?, ?, ?, 'tag', 0, ?)
                """,
                (cat_id, user_id, cleaned_name, data.kind, data.color, now),
            )
        return CategoryOut(
            id=cat_id,
            name=cleaned_name,
            kind=data.kind,
            color=data.color,
            icon="tag",
            is_default=False,
        )

    def _row_to_tx(self, row: sqlite3.Row) -> TransactionOut:
        return TransactionOut(
            id=row["id"],
            type=row["type"],
            amount=Decimal(row["amount"]),
            currency_code=row["currency_code"],
            category_id=row["category_id"],
            category_name=row["category_name"],
            occurred_on=date.fromisoformat(row["occurred_on"]),
            merchant=row["merchant"],
            notes=row["notes"],
            source=row["source"],
            is_demo=bool(row["is_demo"]),
            created_at=_parse_dt(row["created_at"]),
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
        clauses = ["user_id = ?", "is_demo = ?"]
        params: list[object] = [user_id, int(is_demo)]

        if tx_type in ("income", "expense", "deduction"):
            clauses.append("type = ?")
            params.append(tx_type)
        if category_name:
            clauses.append("lower(category_name) = lower(?)")
            params.append(category_name.strip())
        if month:
            clauses.append("substr(occurred_on, 1, 7) = ?")
            params.append(month)
        if start_date:
            clauses.append("occurred_on >= ?")
            params.append(start_date.isoformat())
        if end_date:
            clauses.append("occurred_on <= ?")
            params.append(end_date.isoformat())
        if search:
            clauses.append("(lower(coalesce(merchant, '')) LIKE ? OR lower(coalesce(notes, '')) LIKE ? OR lower(category_name) LIKE ?)")
            q = f"%{search.strip().lower()}%"
            params.extend([q, q, q])

        sql = f"SELECT * FROM transactions WHERE {' AND '.join(clauses)} ORDER BY occurred_on DESC, created_at DESC"
        with self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
            return [self._row_to_tx(r) for r in rows]

    def create_transaction(
        self, user_id: str, data: TransactionCreate, *, is_demo: bool
    ) -> TransactionOut:
        profile = self.get_or_create_profile(user_id)
        tx_id = str(uuid.uuid4())
        now = _now_iso()
        amt = str(q2(data.amount))
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO transactions (
                    id, user_id, type, amount, currency_code, category_id, category_name,
                    occurred_on, merchant, notes, source, is_demo, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tx_id,
                    user_id,
                    data.type,
                    amt,
                    profile.currency_code,
                    data.category_id,
                    data.category_name.strip(),
                    data.occurred_on.isoformat(),
                    data.merchant.strip() if data.merchant else None,
                    data.notes.strip() if data.notes else None,
                    data.source,
                    int(is_demo),
                    now,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()
            return self._row_to_tx(row)

    def update_transaction(
        self, user_id: str, tx_id: str, data: TransactionUpdate, *, is_demo: bool
    ) -> Optional[TransactionOut]:
        updates: dict[str, object] = {}
        raw = data.model_dump(exclude_unset=True)
        for key, val in raw.items():
            if key == "amount" and val is not None:
                updates[key] = str(q2(val))
            elif key == "occurred_on" and val is not None:
                updates[key] = val.isoformat()
            elif key in ("category_name", "merchant", "notes") and isinstance(val, str):
                updates[key] = val.strip()
            else:
                updates[key] = val

        with self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM transactions WHERE id = ? AND user_id = ? AND is_demo = ?",
                (tx_id, user_id, int(is_demo)),
            ).fetchone()
            if existing is None:
                return None
            if updates:
                updates["updated_at"] = _now_iso()
                cols = ", ".join(f"{k} = ?" for k in updates.keys())
                vals = list(updates.values()) + [tx_id, user_id, int(is_demo)]
                conn.execute(
                    f"UPDATE transactions SET {cols} WHERE id = ? AND user_id = ? AND is_demo = ?",
                    vals,
                )
            row = conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()
            return self._row_to_tx(row)

    def delete_transaction(self, user_id: str, tx_id: str, *, is_demo: bool) -> bool:
        with self._connect() as conn:
            linked_contribs = conn.execute(
                "SELECT id, goal_id, amount FROM savings_contributions WHERE transaction_id = ? AND user_id = ? AND is_demo = ?",
                (tx_id, user_id, int(is_demo)),
            ).fetchall()
            cur = conn.execute(
                "DELETE FROM transactions WHERE id = ? AND user_id = ? AND is_demo = ?",
                (tx_id, user_id, int(is_demo)),
            )
            if cur.rowcount <= 0:
                return False
            for sc in linked_contribs:
                goal_row = conn.execute(
                    "SELECT current_amount, target_amount, status FROM savings_goals WHERE id = ? AND user_id = ?",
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
                        "UPDATE savings_goals SET current_amount = ?, status = ? WHERE id = ?",
                        (str(rolled_back), new_status, sc["goal_id"]),
                    )
                conn.execute("DELETE FROM savings_contributions WHERE id = ?", (sc["id"],))
            return True

    def list_income_records(self, user_id: str, *, is_demo: bool) -> list[IncomeRecordOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM income_records WHERE user_id = ? AND is_demo = ? ORDER BY received_date DESC, created_at DESC",
                (user_id, int(is_demo)),
            ).fetchall()
            return [
                IncomeRecordOut(
                    id=r["id"],
                    source_name=r["source_name"],
                    expected_amount=Decimal(r["expected_amount"]) if r["expected_amount"] else None,
                    amount=Decimal(r["amount"]),
                    currency_code=r["currency_code"],
                    received_date=date.fromisoformat(r["received_date"]),
                    status=r["status"],
                    is_recurring_salary=bool(r["is_recurring_salary"]),
                    transaction_id=r["transaction_id"],
                    notes=r["notes"],
                    is_demo=bool(r["is_demo"]),
                )
                for r in rows
            ]

    def create_income_record(
        self, user_id: str, data: IncomeRecordCreate, *, is_demo: bool
    ) -> IncomeRecordOut:
        profile = self.get_or_create_profile(user_id)
        tx_id: Optional[str] = None
        rec_id = str(uuid.uuid4())
        now = _now_iso()
        amt_str = str(q2(data.amount))
        with self._connect() as conn:
            if data.record_transaction:
                tx_id = str(uuid.uuid4())
                conn.execute(
                    """
                    INSERT INTO transactions (
                        id, user_id, type, amount, currency_code, category_id, category_name,
                        occurred_on, merchant, notes, source, is_demo, created_at, updated_at
                    ) VALUES (?, ?, 'income', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tx_id,
                        user_id,
                        amt_str,
                        profile.currency_code,
                        "Salary" if data.is_recurring_salary else "Other Income",
                        data.received_date.isoformat(),
                        data.source_name.strip(),
                        data.notes.strip() if data.notes else None,
                        "salary" if data.is_recurring_salary else "manual",
                        int(is_demo),
                        now,
                        now,
                    ),
                )
            conn.execute(
                """
                INSERT INTO income_records (
                    id, user_id, source_name, expected_amount, amount, currency_code,
                    received_date, status, is_recurring_salary, transaction_id, notes, is_demo, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?)
                """,
                (
                    rec_id,
                    user_id,
                    data.source_name.strip(),
                    str(q2(data.expected_amount)) if data.expected_amount is not None else None,
                    amt_str,
                    profile.currency_code,
                    data.received_date.isoformat(),
                    int(data.is_recurring_salary),
                    tx_id,
                    data.notes,
                    int(is_demo),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM income_records WHERE id = ?", (rec_id,)).fetchone()
            return IncomeRecordOut(
                id=row["id"],
                source_name=row["source_name"],
                expected_amount=Decimal(row["expected_amount"]) if row["expected_amount"] else None,
                amount=Decimal(row["amount"]),
                currency_code=row["currency_code"],
                received_date=date.fromisoformat(row["received_date"]),
                status=row["status"],
                is_recurring_salary=bool(row["is_recurring_salary"]),
                transaction_id=row["transaction_id"],
                notes=row["notes"],
                is_demo=bool(row["is_demo"]),
            )

    def _row_to_budget(self, r: sqlite3.Row) -> BudgetOut:
        return BudgetOut(
            id=r["id"],
            category_name=r["category_name"],
            period_month=date.fromisoformat(r["period_month"]),
            limit_amount=Decimal(r["limit_amount"]),
            currency_code=r["currency_code"],
            alert_threshold_pct=Decimal(r["alert_threshold_pct"]),
            notes=r["notes"],
            is_demo=bool(r["is_demo"]),
        )

    def list_budgets(
        self, user_id: str, *, is_demo: bool, month: Optional[str] = None
    ) -> list[BudgetOut]:
        clauses = ["user_id = ?", "is_demo = ?"]
        params: list[object] = [user_id, int(is_demo)]
        if month:
            clauses.append("substr(period_month, 1, 7) = ?")
            params.append(month)
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM budgets WHERE {' AND '.join(clauses)} ORDER BY category_name ASC",
                params,
            ).fetchall()
            return [self._row_to_budget(r) for r in rows]

    def create_budget(
        self, user_id: str, data: BudgetCreate, *, is_demo: bool
    ) -> BudgetOut:
        profile = self.get_or_create_profile(user_id)
        period_date = f"{data.period_month}-01"
        now = _now_iso()
        with self._connect() as conn:
            existing = conn.execute(
                """
                SELECT id FROM budgets
                WHERE user_id = ? AND is_demo = ? AND period_month = ? AND lower(category_name) = lower(?)
                """,
                (user_id, int(is_demo), period_date, data.category_name.strip()),
            ).fetchone()
            if existing:
                conn.execute(
                    """
                    UPDATE budgets
                    SET limit_amount = ?, alert_threshold_pct = ?, notes = ?
                    WHERE id = ?
                    """,
                    (
                        str(q2(data.limit_amount)),
                        str(q2(data.alert_threshold_pct)),
                        data.notes,
                        existing["id"],
                    ),
                )
                row = conn.execute("SELECT * FROM budgets WHERE id = ?", (existing["id"],)).fetchone()
                return self._row_to_budget(row)

            budget_id = str(uuid.uuid4())
            conn.execute(
                """
                INSERT INTO budgets (
                    id, user_id, category_name, period_month, limit_amount,
                    currency_code, alert_threshold_pct, notes, is_demo, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    budget_id,
                    user_id,
                    data.category_name.strip(),
                    period_date,
                    str(q2(data.limit_amount)),
                    profile.currency_code,
                    str(q2(data.alert_threshold_pct)),
                    data.notes,
                    int(is_demo),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM budgets WHERE id = ?", (budget_id,)).fetchone()
            return self._row_to_budget(row)

    def update_budget(
        self, user_id: str, budget_id: str, data: BudgetUpdate, *, is_demo: bool
    ) -> Optional[BudgetOut]:
        updates: dict[str, object] = {}
        raw = data.model_dump(exclude_unset=True)
        for key, val in raw.items():
            if key in ("limit_amount", "alert_threshold_pct") and val is not None:
                updates[key] = str(q2(val))
            else:
                updates[key] = val
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM budgets WHERE id = ? AND user_id = ? AND is_demo = ?",
                (budget_id, user_id, int(is_demo)),
            ).fetchone()
            if not existing:
                return None
            if updates:
                cols = ", ".join(f"{k} = ?" for k in updates.keys())
                conn.execute(
                    f"UPDATE budgets SET {cols} WHERE id = ? AND user_id = ? AND is_demo = ?",
                    list(updates.values()) + [budget_id, user_id, int(is_demo)],
                )
            row = conn.execute("SELECT * FROM budgets WHERE id = ?", (budget_id,)).fetchone()
            return self._row_to_budget(row)

    def delete_budget(self, user_id: str, budget_id: str, *, is_demo: bool) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM budgets WHERE id = ? AND user_id = ? AND is_demo = ?",
                (budget_id, user_id, int(is_demo)),
            )
            return cur.rowcount > 0

    def _row_to_commitment(self, r: sqlite3.Row) -> CommitmentOut:
        return CommitmentOut(
            id=r["id"],
            title=r["title"],
            amount=Decimal(r["amount"]),
            currency_code=r["currency_code"],
            category_name=r["category_name"],
            due_day=r["due_day"],
            next_due_date=date.fromisoformat(r["next_due_date"]),
            frequency=r["frequency"],
            status=r["status"],
            last_paid_date=_parse_date(r["last_paid_date"]),
            last_transaction_id=r["last_transaction_id"],
            reserve_in_safe_spend=bool(r["reserve_in_safe_spend"]),
            notes=r["notes"],
            is_demo=bool(r["is_demo"]),
        )

    def list_commitments(self, user_id: str, *, is_demo: bool) -> list[CommitmentOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM commitments WHERE user_id = ? AND is_demo = ? ORDER BY status ASC, next_due_date ASC",
                (user_id, int(is_demo)),
            ).fetchall()
            return [self._row_to_commitment(r) for r in rows]

    def create_commitment(
        self, user_id: str, data: CommitmentCreate, *, is_demo: bool
    ) -> CommitmentOut:
        profile = self.get_or_create_profile(user_id)
        cid = str(uuid.uuid4())
        now = _now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO commitments (
                    id, user_id, title, amount, currency_code, category_name,
                    due_day, next_due_date, frequency, status, reserve_in_safe_spend, notes, is_demo, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'upcoming', ?, ?, ?, ?)
                """,
                (
                    cid,
                    user_id,
                    data.title.strip(),
                    str(q2(data.amount)),
                    profile.currency_code,
                    data.category_name.strip(),
                    data.due_day,
                    data.next_due_date.isoformat(),
                    data.frequency,
                    int(data.reserve_in_safe_spend),
                    data.notes,
                    int(is_demo),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM commitments WHERE id = ?", (cid,)).fetchone()
            return self._row_to_commitment(row)

    def update_commitment(
        self, user_id: str, commitment_id: str, data: CommitmentUpdate, *, is_demo: bool
    ) -> Optional[CommitmentOut]:
        updates: dict[str, object] = {}
        raw = data.model_dump(exclude_unset=True)
        for key, val in raw.items():
            if key == "amount" and val is not None:
                updates[key] = str(q2(val))
            elif key == "next_due_date" and val is not None:
                updates[key] = val.isoformat()
            elif key == "reserve_in_safe_spend" and val is not None:
                updates[key] = int(bool(val))
            else:
                updates[key] = val
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM commitments WHERE id = ? AND user_id = ? AND is_demo = ?",
                (commitment_id, user_id, int(is_demo)),
            ).fetchone()
            if not existing:
                return None
            if updates:
                cols = ", ".join(f"{k} = ?" for k in updates.keys())
                conn.execute(
                    f"UPDATE commitments SET {cols} WHERE id = ? AND user_id = ? AND is_demo = ?",
                    list(updates.values()) + [commitment_id, user_id, int(is_demo)],
                )
            row = conn.execute("SELECT * FROM commitments WHERE id = ?", (commitment_id,)).fetchone()
            return self._row_to_commitment(row)

    def pay_commitment(
        self, user_id: str, commitment_id: str, req: CommitmentPayRequest, *, is_demo: bool
    ) -> Optional[CommitmentOut]:
        profile = self.get_or_create_profile(user_id)
        now = _now_iso()
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM commitments WHERE id = ? AND user_id = ? AND is_demo = ?",
                (commitment_id, user_id, int(is_demo)),
            ).fetchone()
            if not existing:
                return None

            c = self._row_to_commitment(existing)
            paid_on = req.paid_on or date.today()
            tx_id: Optional[str] = None
            if req.record_expense_transaction:
                tx_id = str(uuid.uuid4())
                conn.execute(
                    """
                    INSERT INTO transactions (
                        id, user_id, type, amount, currency_code, category_id, category_name,
                        occurred_on, merchant, notes, source, is_demo, created_at, updated_at
                    ) VALUES (?, ?, 'expense', ?, ?, NULL, ?, ?, ?, ?, 'commitment', ?, ?, ?)
                    """,
                    (
                        tx_id,
                        user_id,
                        str(q2(c.amount)),
                        profile.currency_code,
                        c.category_name,
                        paid_on.isoformat(),
                        c.title,
                        f"Commitment paid: {c.title}",
                        int(is_demo),
                        now,
                        now,
                    ),
                )

            if c.frequency == "one_time":
                new_status = "paid"
                new_due = c.next_due_date
            else:
                new_status = "upcoming"
                new_due = advance_commitment_due_date(c.next_due_date, c.due_day, c.frequency)

            conn.execute(
                """
                UPDATE commitments
                SET status = ?, next_due_date = ?, last_paid_date = ?, last_transaction_id = ?
                WHERE id = ? AND user_id = ? AND is_demo = ?
                """,
                (
                    new_status,
                    new_due.isoformat(),
                    paid_on.isoformat(),
                    tx_id,
                    commitment_id,
                    user_id,
                    int(is_demo),
                ),
            )
            row = conn.execute("SELECT * FROM commitments WHERE id = ?", (commitment_id,)).fetchone()
            return self._row_to_commitment(row)

    def delete_commitment(self, user_id: str, commitment_id: str, *, is_demo: bool) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM commitments WHERE id = ? AND user_id = ? AND is_demo = ?",
                (commitment_id, user_id, int(is_demo)),
            )
            return cur.rowcount > 0

    def _row_to_goal(self, r: sqlite3.Row) -> SavingsGoalOut:
        target = Decimal(r["target_amount"])
        current = Decimal(r["current_amount"])
        pct = (
            min(Decimal("100.00"), q2((current / target) * Decimal("100.00")))
            if target > Decimal("0.00")
            else Decimal("0.00")
        )
        return SavingsGoalOut(
            id=r["id"],
            name=r["name"],
            target_amount=target,
            current_amount=current,
            currency_code=r["currency_code"],
            target_date=_parse_date(r["target_date"]),
            monthly_contribution_target=(
                Decimal(r["monthly_contribution_target"])
                if r["monthly_contribution_target"] is not None
                else None
            ),
            is_protected=bool(r["is_protected"]),
            status=r["status"],
            progress_pct=pct,
            notes=r["notes"],
            is_demo=bool(r["is_demo"]),
        )

    def list_savings_goals(self, user_id: str, *, is_demo: bool) -> list[SavingsGoalOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM savings_goals WHERE user_id = ? AND is_demo = ? ORDER BY created_at DESC",
                (user_id, int(is_demo)),
            ).fetchall()
            return [self._row_to_goal(r) for r in rows]

    def create_savings_goal(
        self, user_id: str, data: SavingsGoalCreate, *, is_demo: bool
    ) -> SavingsGoalOut:
        profile = self.get_or_create_profile(user_id)
        gid = str(uuid.uuid4())
        now = _now_iso()
        status = "completed" if q2(data.current_amount) >= q2(data.target_amount) else "active"
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO savings_goals (
                    id, user_id, name, target_amount, current_amount, currency_code,
                    target_date, monthly_contribution_target, is_protected, status, notes, is_demo, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    gid,
                    user_id,
                    data.name.strip(),
                    str(q2(data.target_amount)),
                    str(q2(data.current_amount)),
                    profile.currency_code,
                    data.target_date.isoformat() if data.target_date else None,
                    str(q2(data.monthly_contribution_target))
                    if data.monthly_contribution_target is not None
                    else None,
                    int(data.is_protected),
                    status,
                    data.notes,
                    int(is_demo),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM savings_goals WHERE id = ?", (gid,)).fetchone()
            return self._row_to_goal(row)

    def update_savings_goal(
        self, user_id: str, goal_id: str, data: SavingsGoalUpdate, *, is_demo: bool
    ) -> Optional[SavingsGoalOut]:
        updates: dict[str, object] = {}
        raw = data.model_dump(exclude_unset=True)
        for key, val in raw.items():
            if key in ("target_amount", "monthly_contribution_target"):
                updates[key] = str(q2(val)) if val is not None else None
            elif key == "target_date":
                updates[key] = val.isoformat() if val is not None else None
            elif key == "is_protected" and val is not None:
                updates[key] = int(bool(val))
            else:
                updates[key] = val
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM savings_goals WHERE id = ? AND user_id = ? AND is_demo = ?",
                (goal_id, user_id, int(is_demo)),
            ).fetchone()
            if not existing:
                return None
            if updates:
                cols = ", ".join(f"{k} = ?" for k in updates.keys())
                conn.execute(
                    f"UPDATE savings_goals SET {cols} WHERE id = ? AND user_id = ? AND is_demo = ?",
                    list(updates.values()) + [goal_id, user_id, int(is_demo)],
                )
            row = conn.execute("SELECT * FROM savings_goals WHERE id = ?", (goal_id,)).fetchone()
            return self._row_to_goal(row)

    def delete_savings_goal(self, user_id: str, goal_id: str, *, is_demo: bool) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM savings_goals WHERE id = ? AND user_id = ? AND is_demo = ?",
                (goal_id, user_id, int(is_demo)),
            )
            return cur.rowcount > 0

    def list_savings_contributions(
        self, user_id: str, *, is_demo: bool
    ) -> list[SavingsContributionOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM savings_contributions WHERE user_id = ? AND is_demo = ? ORDER BY contributed_on DESC, created_at DESC",
                (user_id, int(is_demo)),
            ).fetchall()
            return [
                SavingsContributionOut(
                    id=r["id"],
                    goal_id=r["goal_id"],
                    amount=Decimal(r["amount"]),
                    contributed_on=date.fromisoformat(r["contributed_on"]),
                    allocation_type=r["allocation_type"],
                    transaction_id=r["transaction_id"],
                    notes=r["notes"],
                    is_demo=bool(r["is_demo"]),
                )
                for r in rows
            ]

    def create_savings_contribution(
        self, user_id: str, data: SavingsContributionCreate, *, is_demo: bool
    ) -> Optional[SavingsContributionOut]:
        profile = self.get_or_create_profile(user_id)
        cid = str(uuid.uuid4())
        now = _now_iso()
        amt = q2(data.amount)
        with self._connect() as conn:
            goal_row = conn.execute(
                "SELECT * FROM savings_goals WHERE id = ? AND user_id = ? AND is_demo = ?",
                (data.goal_id, user_id, int(is_demo)),
            ).fetchone()
            if not goal_row:
                return None

            tx_id: Optional[str] = None
            if data.allocation_type == "external_transfer":
                tx_id = str(uuid.uuid4())
                conn.execute(
                    """
                    INSERT INTO transactions (
                        id, user_id, type, amount, currency_code, category_id, category_name,
                        occurred_on, merchant, notes, source, is_demo, created_at, updated_at
                    ) VALUES (?, ?, 'expense', ?, ?, NULL, 'Savings Transfer', ?, ?, ?, 'savings_transfer', ?, ?, ?)
                    """,
                    (
                        tx_id,
                        user_id,
                        str(amt),
                        profile.currency_code,
                        data.contributed_on.isoformat(),
                        goal_row["name"],
                        data.notes or f"External savings transfer to {goal_row['name']}",
                        int(is_demo),
                        now,
                        now,
                    ),
                )

            new_current = q2(Decimal(goal_row["current_amount"]) + amt)
            target_amt = Decimal(goal_row["target_amount"])
            new_status = "completed" if new_current >= target_amt else goal_row["status"]

            conn.execute(
                """
                INSERT INTO savings_contributions (
                    id, user_id, goal_id, amount, contributed_on, allocation_type,
                    transaction_id, notes, is_demo, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cid,
                    user_id,
                    data.goal_id,
                    str(amt),
                    data.contributed_on.isoformat(),
                    data.allocation_type,
                    tx_id,
                    data.notes,
                    int(is_demo),
                    now,
                ),
            )
            conn.execute(
                "UPDATE savings_goals SET current_amount = ?, status = ? WHERE id = ?",
                (str(new_current), new_status, data.goal_id),
            )
            row = conn.execute("SELECT * FROM savings_contributions WHERE id = ?", (cid,)).fetchone()
            return SavingsContributionOut(
                id=row["id"],
                goal_id=row["goal_id"],
                amount=Decimal(row["amount"]),
                contributed_on=date.fromisoformat(row["contributed_on"]),
                allocation_type=row["allocation_type"],
                transaction_id=row["transaction_id"],
                notes=row["notes"],
                is_demo=bool(row["is_demo"]),
            )

    def list_ai_conversations(self, user_id: str) -> list[AIConversationOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM ai_conversations WHERE user_id = ? ORDER BY updated_at DESC",
                (user_id,),
            ).fetchall()
            return [
                AIConversationOut(
                    id=r["id"],
                    title=r["title"],
                    updated_at=_parse_dt(r["updated_at"]),
                )
                for r in rows
            ]

    def create_ai_conversation(self, user_id: str, title: str) -> AIConversationOut:
        cid = str(uuid.uuid4())
        now = _now_iso()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO ai_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                (cid, user_id, title[:150], now, now),
            )
        return AIConversationOut(id=cid, title=title[:150], updated_at=_parse_dt(now))

    def _row_to_ai_msg(self, r: sqlite3.Row) -> AIMessageOut:
        pending = json.loads(r["pending_action"]) if r["pending_action"] else None
        return AIMessageOut(
            id=r["id"],
            conversation_id=r["conversation_id"],
            role=r["role"],
            content=r["content"],
            tool_name=r["tool_name"],
            tool_result=json.loads(r["tool_result"]) if r["tool_result"] else None,
            requires_confirmation=bool(r["requires_confirmation"]),
            confirmation_status=r["confirmation_status"],
            pending_action=PendingActionPayload(**pending) if pending else None,
            created_at=_parse_dt(r["created_at"]),
        )

    def list_ai_messages(self, user_id: str, conversation_id: str) -> list[AIMessageOut]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM ai_messages WHERE user_id = ? AND conversation_id = ? ORDER BY created_at ASC",
                (user_id, conversation_id),
            ).fetchall()
            return [self._row_to_ai_msg(r) for r in rows]

    def get_ai_message(self, user_id: str, message_id: str) -> Optional[AIMessageOut]:
        with self._connect() as conn:
            r = conn.execute(
                "SELECT * FROM ai_messages WHERE user_id = ? AND id = ?",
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
        mid = str(uuid.uuid4())
        now = _now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO ai_messages (
                    id, conversation_id, user_id, role, content, tool_name, tool_result,
                    requires_confirmation, confirmation_status, pending_action, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    mid,
                    conversation_id,
                    user_id,
                    role,
                    content,
                    tool_name,
                    json.dumps(tool_result) if tool_result is not None else None,
                    int(requires_confirmation),
                    confirmation_status,
                    json.dumps(pending_action) if pending_action is not None else None,
                    now,
                ),
            )
            conn.execute(
                "UPDATE ai_conversations SET updated_at = ? WHERE id = ? AND user_id = ?",
                (now, conversation_id, user_id),
            )
            r = conn.execute("SELECT * FROM ai_messages WHERE id = ?", (mid,)).fetchone()
            return self._row_to_ai_msg(r)

    def update_ai_message_confirmation(
        self, user_id: str, message_id: str, status: str
    ) -> Optional[AIMessageOut]:
        with self._connect() as conn:
            conn.execute(
                "UPDATE ai_messages SET confirmation_status = ? WHERE id = ? AND user_id = ?",
                (status, message_id, user_id),
            )
            r = conn.execute(
                "SELECT * FROM ai_messages WHERE id = ? AND user_id = ?",
                (message_id, user_id),
            ).fetchone()
            return self._row_to_ai_msg(r) if r else None

