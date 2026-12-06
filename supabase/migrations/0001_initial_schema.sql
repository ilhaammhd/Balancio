-- ============================================================================
-- Personal Accountant - Migration 0001: Initial PostgreSQL Schema
-- All monetary values use NUMERIC(14, 2) to guarantee exact decimal arithmetic.
-- Designed for single-user privacy first, with clean multi-user isolation.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- Shared Trigger Functions
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. Profiles (1:1 with auth.users)
-- ----------------------------------------------------------------------------

CREATE TABLE public.profiles (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name text,
    currency_code char(3) NOT NULL DEFAULT 'INR'
        CHECK (currency_code ~ '^[A-Z]{3}$'),
    currency_symbol text NOT NULL DEFAULT '₹'
        CHECK (char_length(currency_symbol) BETWEEN 1 AND 5),
    monthly_income_expected numeric(14, 2)
        CHECK (monthly_income_expected IS NULL OR monthly_income_expected >= 0),
    salary_day smallint
        CHECK (salary_day IS NULL OR (salary_day BETWEEN 1 AND 31)),
    next_payday date,
    starting_balance numeric(14, 2) NOT NULL DEFAULT 0.00,
    starting_balance_as_of date,
    monthly_savings_target numeric(14, 2)
        CHECK (monthly_savings_target IS NULL OR monthly_savings_target >= 0),
    theme text NOT NULL DEFAULT 'dark'
        CHECK (theme IN ('dark', 'light', 'system')),
    onboarding_completed boolean NOT NULL DEFAULT false,
    demo_mode_enabled boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Automatically provision a profile row when a Supabase Auth user is created.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. Categories
-- ----------------------------------------------------------------------------

CREATE TABLE public.categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
    kind text NOT NULL DEFAULT 'expense'
        CHECK (kind IN ('expense', 'income', 'both')),
    color text CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
    icon text,
    is_default boolean NOT NULL DEFAULT false,
    is_archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_categories_user_name_kind
    ON public.categories (user_id, lower(btrim(name)), kind);

CREATE INDEX idx_categories_user_active
    ON public.categories (user_id, is_archived, kind);

CREATE TRIGGER trg_categories_updated_at
    BEFORE UPDATE ON public.categories
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Transactions (Single source of truth for actual cash inflows/outflows)
-- ----------------------------------------------------------------------------

CREATE TABLE public.transactions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    type text NOT NULL CHECK (type IN ('income', 'expense')),
    amount numeric(14, 2) NOT NULL CHECK (amount > 0),
    currency_code char(3) NOT NULL DEFAULT 'INR'
        CHECK (currency_code ~ '^[A-Z]{3}$'),
    category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
    category_name text NOT NULL DEFAULT 'Uncategorized'
        CHECK (char_length(btrim(category_name)) BETWEEN 1 AND 60),
    occurred_on date NOT NULL,
    merchant text,
    notes text,
    source text NOT NULL DEFAULT 'manual'
        CHECK (source IN ('manual', 'ai_confirmed', 'commitment', 'salary', 'savings_transfer', 'demo')),
    is_demo boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_transactions_user_date
    ON public.transactions (user_id, occurred_on DESC, created_at DESC);

CREATE INDEX idx_transactions_user_type_date
    ON public.transactions (user_id, type, occurred_on DESC);

CREATE INDEX idx_transactions_user_category
    ON public.transactions (user_id, category_id)
    WHERE category_id IS NOT NULL;

CREATE INDEX idx_transactions_user_demo
    ON public.transactions (user_id, is_demo);

CREATE TRIGGER trg_transactions_updated_at
    BEFORE UPDATE ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Income Records (Salary schedule & variable income log)
-- ----------------------------------------------------------------------------

CREATE TABLE public.income_records (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    source_name text NOT NULL CHECK (char_length(btrim(source_name)) BETWEEN 1 AND 100),
    expected_amount numeric(14, 2)
        CHECK (expected_amount IS NULL OR expected_amount >= 0),
    amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
    currency_code char(3) NOT NULL DEFAULT 'INR'
        CHECK (currency_code ~ '^[A-Z]{3}$'),
    received_date date NOT NULL,
    status text NOT NULL DEFAULT 'received'
        CHECK (status IN ('expected', 'received', 'skipped')),
    is_recurring_salary boolean NOT NULL DEFAULT false,
    pay_period_start date,
    pay_period_end date,
    -- Links to the ledger transaction when received to prevent double-counting
    transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
    notes text,
    is_demo boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_income_period_range
        CHECK (pay_period_end IS NULL OR pay_period_start IS NULL OR pay_period_end >= pay_period_start)
);

CREATE INDEX idx_income_records_user_date
    ON public.income_records (user_id, received_date DESC);

CREATE INDEX idx_income_records_user_status
    ON public.income_records (user_id, status);

CREATE TRIGGER trg_income_records_updated_at
    BEFORE UPDATE ON public.income_records
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Budgets (Monthly category spending limits)
-- ----------------------------------------------------------------------------

CREATE TABLE public.budgets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
    category_name text NOT NULL CHECK (char_length(btrim(category_name)) BETWEEN 1 AND 60),
    period_month date NOT NULL
        CHECK (EXTRACT(DAY FROM period_month) = 1),
    limit_amount numeric(14, 2) NOT NULL CHECK (limit_amount >= 0),
    currency_code char(3) NOT NULL DEFAULT 'INR'
        CHECK (currency_code ~ '^[A-Z]{3}$'),
    alert_threshold_pct numeric(5, 2) NOT NULL DEFAULT 80.00
        CHECK (alert_threshold_pct > 0 AND alert_threshold_pct <= 100),
    notes text,
    is_demo boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_budgets_user_month_category_demo
    ON public.budgets (user_id, period_month, lower(btrim(category_name)), is_demo);

CREATE INDEX idx_budgets_user_month
    ON public.budgets (user_id, period_month DESC);

CREATE TRIGGER trg_budgets_updated_at
    BEFORE UPDATE ON public.budgets
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Commitments (Fixed recurring & upcoming obligations)
-- ----------------------------------------------------------------------------

CREATE TABLE public.commitments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
    amount numeric(14, 2) NOT NULL CHECK (amount > 0),
    currency_code char(3) NOT NULL DEFAULT 'INR'
        CHECK (currency_code ~ '^[A-Z]{3}$'),
    category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
    category_name text NOT NULL DEFAULT 'Bills & Commitments'
        CHECK (char_length(btrim(category_name)) BETWEEN 1 AND 60),
    due_day smallint NOT NULL CHECK (due_day BETWEEN 1 AND 31),
    next_due_date date NOT NULL,
    frequency text NOT NULL DEFAULT 'monthly'
        CHECK (frequency IN ('monthly', 'weekly', 'quarterly', 'yearly', 'one_time')),
    status text NOT NULL DEFAULT 'upcoming'
        CHECK (status IN ('upcoming', 'paid', 'paused')),
    last_paid_date date,
    -- Links to expense transaction when marked paid so commitment is not double-counted
    last_transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
    reserve_in_safe_spend boolean NOT NULL DEFAULT true,
    notes text,
    is_demo boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_commitments_user_status_due
    ON public.commitments (user_id, status, next_due_date ASC);

CREATE TRIGGER trg_commitments_updated_at
    BEFORE UPDATE ON public.commitments
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. Savings Goals
-- ----------------------------------------------------------------------------

CREATE TABLE public.savings_goals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    target_amount numeric(14, 2) NOT NULL CHECK (target_amount > 0),
    current_amount numeric(14, 2) NOT NULL DEFAULT 0.00 CHECK (current_amount >= 0),
    currency_code char(3) NOT NULL DEFAULT 'INR'
        CHECK (currency_code ~ '^[A-Z]{3}$'),
    target_date date,
    monthly_contribution_target numeric(14, 2)
        CHECK (monthly_contribution_target IS NULL OR monthly_contribution_target >= 0),
    -- Protected goals reduce discretionary safe spending without altering actual balance
    is_protected boolean NOT NULL DEFAULT true,
    status text NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'completed', 'paused')),
    notes text,
    is_demo boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, user_id)
);

CREATE INDEX idx_savings_goals_user_status
    ON public.savings_goals (user_id, status);

CREATE TRIGGER trg_savings_goals_updated_at
    BEFORE UPDATE ON public.savings_goals
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Savings Contributions
-- ----------------------------------------------------------------------------

CREATE TABLE public.savings_contributions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    goal_id uuid NOT NULL,
    amount numeric(14, 2) NOT NULL CHECK (amount > 0),
    contributed_on date NOT NULL,
    -- 'reserve': earmarked inside main balance; 'external_transfer': linked to expense tx
    allocation_type text NOT NULL DEFAULT 'reserve'
        CHECK (allocation_type IN ('reserve', 'external_transfer')),
    transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
    notes text,
    is_demo boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_savings_contrib_goal_owner
        FOREIGN KEY (goal_id, user_id)
        REFERENCES public.savings_goals(id, user_id)
        ON DELETE CASCADE
);

CREATE INDEX idx_savings_contributions_user_goal_date
    ON public.savings_contributions (user_id, goal_id, contributed_on DESC);

-- ----------------------------------------------------------------------------
-- 9. AI Conversations & Messages
-- ----------------------------------------------------------------------------

CREATE TABLE public.ai_conversations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL DEFAULT 'Financial Consultation'
        CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
    is_archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, user_id)
);

CREATE INDEX idx_ai_conversations_user_updated
    ON public.ai_conversations (user_id, updated_at DESC);

CREATE TRIGGER trg_ai_conversations_updated_at
    BEFORE UPDATE ON public.ai_conversations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.ai_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
    content text NOT NULL,
    tool_calls jsonb,
    tool_name text,
    tool_result jsonb,
    requires_confirmation boolean NOT NULL DEFAULT false,
    confirmation_status text
        CHECK (confirmation_status IS NULL OR confirmation_status IN ('pending', 'confirmed', 'rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_ai_messages_conv_owner
        FOREIGN KEY (conversation_id, user_id)
        REFERENCES public.ai_conversations(id, user_id)
        ON DELETE CASCADE
);

CREATE INDEX idx_ai_messages_conv_created
    ON public.ai_messages (conversation_id, created_at ASC);

CREATE INDEX idx_ai_messages_user_pending_confirm
    ON public.ai_messages (user_id, confirmation_status)
    WHERE requires_confirmation = true;

