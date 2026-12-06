-- ============================================================================
-- Personal Accountant - Migration 0002: Row Level Security (RLS) Policies
-- Enforces strict per-user isolation across all tables for authenticated users.
-- Anonymous role ('anon') has zero read/write access to any financial table.
-- ============================================================================

-- Enable RLS on every public table
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.income_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commitments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.savings_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.savings_contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 1. Profiles Policies
-- ----------------------------------------------------------------------------

CREATE POLICY "profiles_select_own"
    ON public.profiles FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = id);

CREATE POLICY "profiles_insert_own"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT auth.uid()) = id);

CREATE POLICY "profiles_update_own"
    ON public.profiles FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = id)
    WITH CHECK ((SELECT auth.uid()) = id);

-- Profiles are deleted via auth.users cascade, or explicitly by owner
CREATE POLICY "profiles_delete_own"
    ON public.profiles FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = id);

-- ----------------------------------------------------------------------------
-- 2. Categories Policies
-- ----------------------------------------------------------------------------

CREATE POLICY "categories_select_own"
    ON public.categories FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "categories_insert_own"
    ON public.categories FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "categories_update_own"
    ON public.categories FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "categories_delete_own"
    ON public.categories FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 3. Transactions Policies (including optional category_id ownership check)
-- ----------------------------------------------------------------------------

CREATE POLICY "transactions_select_own"
    ON public.transactions FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "transactions_insert_own"
    ON public.transactions FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            category_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.categories c
                WHERE c.id = category_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "transactions_update_own"
    ON public.transactions FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            category_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.categories c
                WHERE c.id = category_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "transactions_delete_own"
    ON public.transactions FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 4. Income Records Policies
-- ----------------------------------------------------------------------------

CREATE POLICY "income_records_select_own"
    ON public.income_records FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "income_records_insert_own"
    ON public.income_records FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            transaction_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.id = transaction_id AND t.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "income_records_update_own"
    ON public.income_records FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            transaction_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.id = transaction_id AND t.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "income_records_delete_own"
    ON public.income_records FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 5. Budgets Policies
-- ----------------------------------------------------------------------------

CREATE POLICY "budgets_select_own"
    ON public.budgets FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "budgets_insert_own"
    ON public.budgets FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            category_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.categories c
                WHERE c.id = category_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "budgets_update_own"
    ON public.budgets FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            category_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.categories c
                WHERE c.id = category_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "budgets_delete_own"
    ON public.budgets FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 6. Commitments Policies
-- ----------------------------------------------------------------------------

CREATE POLICY "commitments_select_own"
    ON public.commitments FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "commitments_insert_own"
    ON public.commitments FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            category_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.categories c
                WHERE c.id = category_id AND c.user_id = (SELECT auth.uid())
            )
        )
        AND (
            last_transaction_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.id = last_transaction_id AND t.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "commitments_update_own"
    ON public.commitments FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            category_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.categories c
                WHERE c.id = category_id AND c.user_id = (SELECT auth.uid())
            )
        )
        AND (
            last_transaction_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.id = last_transaction_id AND t.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "commitments_delete_own"
    ON public.commitments FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 7. Savings Goals Policies
-- ----------------------------------------------------------------------------

CREATE POLICY "savings_goals_select_own"
    ON public.savings_goals FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "savings_goals_insert_own"
    ON public.savings_goals FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "savings_goals_update_own"
    ON public.savings_goals FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "savings_goals_delete_own"
    ON public.savings_goals FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 8. Savings Contributions Policies
-- ----------------------------------------------------------------------------

CREATE POLICY "savings_contributions_select_own"
    ON public.savings_contributions FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "savings_contributions_insert_own"
    ON public.savings_contributions FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.savings_goals g
            WHERE g.id = goal_id AND g.user_id = (SELECT auth.uid())
        )
        AND (
            transaction_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.transactions t
                WHERE t.id = transaction_id AND t.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "savings_contributions_update_own"
    ON public.savings_contributions FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.savings_goals g
            WHERE g.id = goal_id AND g.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "savings_contributions_delete_own"
    ON public.savings_contributions FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 9. AI Conversations & Messages Policies
-- ----------------------------------------------------------------------------

CREATE POLICY "ai_conversations_select_own"
    ON public.ai_conversations FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "ai_conversations_insert_own"
    ON public.ai_conversations FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "ai_conversations_update_own"
    ON public.ai_conversations FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "ai_conversations_delete_own"
    ON public.ai_conversations FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "ai_messages_select_own"
    ON public.ai_messages FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "ai_messages_insert_own"
    ON public.ai_messages FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.ai_conversations c
            WHERE c.id = conversation_id AND c.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "ai_messages_update_own"
    ON public.ai_messages FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "ai_messages_delete_own"
    ON public.ai_messages FOR DELETE
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

