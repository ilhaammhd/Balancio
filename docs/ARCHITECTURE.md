# Personal Accountant — System Architecture

## 1. Product Vision & Scope

**Personal Accountant** is a private, single-user-first (and multi-user-ready) AI-powered personal finance assistant built to help manage monthly salary, expenses, fixed commitments, category budgets, and savings goals so the user never runs out of money before payday.

### Core Guardrails
- **Advisory AI only**: The AI Accountant recommends, explains, and prepares structured financial records (with confirmation where uncertain). It never initiates bank transfers, UPI payments, or autonomous financial actions.
- **Zero Banking Credentials**: No bank logins, UPI PINs, card PINs, or OTPs are ever collected or stored.
- **Deterministic Financial Math**: All balances, discretionary funds, commitments, savings allocations, and daily safe-spending allowances are computed deterministically in the Python backend using fixed-point `Decimal` (`NUMERIC(14, 2)` in PostgreSQL). The LLM never calculates or fabricates balances.
- **Explicit Demo Separation**: Demo data is strictly isolated via `is_demo` flags and explicit demo mode toggles so sample data is never mixed with real financial records.

---

## 2. High-Level Architecture

```
+-------------------------------------------------------------------+
|                     Frontend (Next.js / React)                    |
|  TypeScript • Tailwind CSS • shadcn/ui • Recharts • Supabase Auth |
|  - Only uses NEXT_PUBLIC_* env vars (Supabase URL + Anon Key)     |
|  - Sends Supabase JWT (Authorization: Bearer <token>) to Backend  |
+---------------------------------+---------------------------------+
                                  | HTTPS / REST JSON
                                  v
+-------------------------------------------------------------------+
|                  Backend API (Python / FastAPI)                   |
|  Pydantic v2 • Deterministic Financial Engine • AI Tool Router    |
|  - Verifies Supabase JWT & extracts server-side user_id (sub)     |
|  - Enforces user-scoped DB queries + Pydantic input validation    |
|  - Executes deterministic financial calculations (Decimal)        |
|  - Invokes configured LLM API with strict JSON tool schemas       |
+---------------------------------+---------------------------------+
                                  | SQL (psycopg / Supabase PostgREST)
                                  v
+-------------------------------------------------------------------+
|               Database & Auth (Supabase PostgreSQL)               |
|  - Supabase Auth (auth.users)                                     |
|  - Normalized tables with NUMERIC(14, 2) monetary columns         |
|  - Row Level Security (RLS) enforced on every user table          |
+-------------------------------------------------------------------+
```

---

## 3. Financial Engine Accounting Model (Deterministic)

To prevent double-counting and provide a trustworthy **Daily Safe-Spending Allowance**, the engine separates **Actual Recorded Balance** from **Reserved Commitments**, **Protected Savings**, and **Planned Budgets**:

1. **Actual Recorded Balance**:
   $$\text{Recorded Balance} = \text{Starting Balance} + \sum \text{Income Transactions} - \sum \text{Expense Transactions}$$
   *(Calculated over non-demo records on or after `starting_balance_as_of`, or all records when no cutoff is set.)*
   - Note: `income_records` tracks salary schedule/history (`expected` vs `received`). When marked `received`, it links to a `transactions` row (`transaction_id`) so salary is never counted twice.

2. **Reserved Unpaid Commitments (Current Pay Period)**:
   - Sum of `commitments` where `status = 'upcoming'`, `reserve_in_safe_spend = true`, and `next_due_date` falls on or before the next payday (or end of current budget period).
   - Once a commitment is paid, it links to an expense `transaction` and transitions to `paid` (or advances `next_due_date` for the next cycle), moving out of "reserved upcoming" and into "actual expenses"—preventing double-counting.

3. **Protected Savings Allocations**:
   - `savings_contributions` with `allocation_type = 'reserve'` represent money earmarked inside the user's primary account for a protected goal (`is_protected = true`). These reduce **Discretionary Remaining Money** without altering **Actual Recorded Balance**.
   - `savings_contributions` with `allocation_type = 'external_transfer'` link to an expense `transaction_id` (money moved to an external savings account), so they reduce Recorded Balance once and are not subtracted a second time as an internal reserve.

4. **Remaining Discretionary Money**:
   $$\text{Discretionary Remaining} = \text{Recorded Balance} - \text{Reserved Unpaid Commitments} - \text{Protected Savings Reserves}$$
   *(Clamped safely for daily allowance if negative, while surfacing an explicit deficit warning rather than hiding negative balances.)*

5. **Daily Safe-Spending Allowance**:
   $$\text{Remaining Days} = \max(1, (\text{Next Payday} - \text{Today}).\text{days})$$
   $$\text{Daily Safe Spend} = \begin{cases} \frac{\text{Discretionary Remaining}}{\text{Remaining Days}} & \text{if } \text{Discretionary Remaining} > 0 \\ 0.00 & \text{otherwise} \end{cases}$$
   - Edge cases handled explicitly: missing `next_payday` falls back to end of current calendar month; `next_payday <= today` uses `1` day and flags payday overdue/due; zero or negative balances never produce NaN, division-by-zero, or misleading positive allowances.

---

## 4. Security & Multi-User Readiness

- **Authentication**: Supabase Auth manages user identity (`auth.users`) and issues signed JWTs.
- **Authorization (Defense in Depth)**:
  1. **FastAPI Dependency**: Validates JWT signature/claims server-side and derives `user_id` strictly from `token.sub`. Client payloads never dictate `user_id`.
  2. **Repository Layer**: Every SQL query filters explicitly by `user_id = :current_user_id`.
  3. **PostgreSQL Row Level Security (RLS)**: Every table enables RLS with policies checking `(SELECT auth.uid()) = user_id` for `SELECT`, `INSERT`, `UPDATE`, and `DELETE`.
  4. **Cross-Table Ownership**: Composite foreign keys (`(goal_id, user_id)`, `(conversation_id, user_id)`) and RLS `WITH CHECK` clauses prevent attaching records to another user's parent entity.
- **Secrets Management**:
  - `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `DATABASE_URL`, and `LLM_API_KEY` reside strictly in backend environment variables.
  - Frontend only receives `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `NEXT_PUBLIC_API_URL`.

---

## 5. Database Schema Overview

Normalized tables in `public` schema (defined in `supabase/migrations/`):
- `profiles`: User preferences, currency (`INR`/`₹` default), expected monthly income, salary day, next payday, starting balance, savings target, theme, onboarding flag.
- `categories`: Default and custom spending/income categories per user.
- `income_records`: Expected and received salary/income logs with optional link to `transactions`.
- `transactions`: Single source of truth for recorded cash inflows (`income`) and outflows (`expense`).
- `budgets`: Monthly category spending limits (`period_month` normalized to 1st of month) and alert thresholds.
- `commitments`: Fixed recurring/one-time bills with due day, next due date, frequency, and safe-spend reservation flag.
- `savings_goals`: Goal targets, current accumulated amount, deadline, and protection flag.
- `savings_contributions`: Manual contribution logs linked to `savings_goals` and optionally to `transactions`.
- `ai_conversations` & `ai_messages`: Persistent AI Accountant thread history, tool call traces, and pending confirmation states.

---

## 6. AI Accountant Architecture

- **Provider Abstraction**: Configured via `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`, and `LLM_BASE_URL`.
- **Graceful Degradation**: If `LLM_API_KEY` is unset, `/api/v1/ai/status` reports `configured: false` and the UI displays a clean setup guide while every non-AI feature works 100%.
- **Authorized Tools** (all inputs validated by Pydantic + scoped to authenticated `user_id`):
  - `get_financial_summary`
  - `calculate_safe_spending`
  - `get_budget_status`
  - `analyze_spending`
  - `list_upcoming_commitments`
  - `add_transaction` (requires explicit confirmation when amount, type, date, or category is ambiguous/uncertain)
  - `create_savings_goal`

