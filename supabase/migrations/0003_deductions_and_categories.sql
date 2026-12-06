-- ============================================================================
-- Personal Accountant - Migration 0003: Support 'deduction' transaction type
-- ============================================================================

ALTER TABLE public.transactions
    DROP CONSTRAINT IF EXISTS transactions_type_check;

ALTER TABLE public.transactions
    ADD CONSTRAINT transactions_type_check
    CHECK (type IN ('income', 'expense', 'deduction'));
