-- ============================================================================
-- Balancio (Personal AI Accountant) - Explicit Seed Helpers (Opt-In Only)
-- Demo data is ALWAYS tagged with is_demo = true and is NEVER loaded
-- automatically as real financial records.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.provision_default_categories(target_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.categories (user_id, name, kind, color, icon, is_default)
    VALUES
        (target_user_id, 'Salary', 'income', '#778D7A', 'wallet', true),
        (target_user_id, 'Other Income', 'income', '#778D7A', 'plus-circle', true),
        (target_user_id, 'Food', 'expense', '#415A77', 'utensils', true),
        (target_user_id, 'Travel', 'expense', '#415A77', 'car', true),
        (target_user_id, 'Shopping', 'expense', '#D4C4A8', 'shopping-bag', true),
        (target_user_id, 'Bills', 'expense', '#D4C4A8', 'receipt', true),
        (target_user_id, 'Rent', 'expense', '#415A77', 'home', true),
        (target_user_id, 'Healthcare', 'expense', '#778D7A', 'heart-pulse', true),
        (target_user_id, 'Subscriptions', 'expense', '#415A77', 'repeat', true),
        (target_user_id, 'Loan Repayment', 'expense', '#C86D6D', 'landmark', true),
        (target_user_id, 'Bank Charges', 'expense', '#C86D6D', 'credit-card', true),
        (target_user_id, 'Other', 'both', '#778D7A', 'circle-dot', true)
    ON CONFLICT DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.provision_default_categories(uuid) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON FUNCTION public.provision_default_categories(uuid) FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON FUNCTION public.provision_default_categories(uuid) FROM authenticated;
    END IF;
END;
$$;
