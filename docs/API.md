# Balancio — REST API Reference

Base URL (local): `http://localhost:8000/api/v1`

## Authentication
- When `SUPABASE_JWT_SECRET` is configured (required in `APP_ENV=production`), all routes except `/health` require `Authorization: Bearer <supabase_access_token>`.
- User identity (`user_id`) is derived strictly server-side from the verified JWT `sub` claim.
- In `development`/`test` without `SUPABASE_JWT_SECRET`, requests use the dedicated local single-user profile.

---

## Endpoints

### Health
- `GET /api/v1/health` — Returns service health, default currency (`INR`/`₹`), and boolean integration readiness (`database_configured`, `supabase_configured`, `ai_configured`).

### Dashboard & Onboarding
- `GET /api/v1/dashboard?month=YYYY-MM` — Returns `profile`, deterministic `snapshot` (available balance, today's spending, monthly spending, average monthly spending, monthly net savings, daily safe spend, payday countdown, category breakdown, budget statuses, insights, sparkline, and 6-month cashflow series), `recent_transactions`, `upcoming_commitments`, `savings_goals`, and `has_real_records`.
- `GET /api/v1/profile` / `PUT /api/v1/profile` — Read or update user profile, currency, salary schedule, starting balance, and theme.
- `POST /api/v1/onboarding` — Saves initial financial setup, custom categories, and fixed commitments.
- `POST /api/v1/demo/toggle` (`{"enabled": true|false}`) — Switches between real records (`is_demo = false`) and isolated sample INR records (`is_demo = true`).
- `POST /api/v1/demo/reset` — Resets isolated demo records.

### Categories & Transactions
- `GET /api/v1/categories` / `POST /api/v1/categories` — List or create custom categories.
- `GET /api/v1/transactions` — Filter by `search`, `type` (`income|expense|deduction`), `category_name`, `month` (`YYYY-MM`), `start_date`, `end_date`.
- `POST /api/v1/transactions` — Create an income, expense, or deduction record (`amount > 0`).
- `PUT /api/v1/transactions/{tx_id}` — Edit transaction fields.
- `DELETE /api/v1/transactions/{tx_id}` — Delete transaction.

### Income & Commitments
- `GET /api/v1/income` / `POST /api/v1/income` — List or record salary credits (automatically links a transaction to prevent double-counting).
- `GET /api/v1/commitments` / `POST /api/v1/commitments` / `PUT /api/v1/commitments/{id}` / `DELETE /api/v1/commitments/{id}` — Manage recurring or one-time bills.
- `POST /api/v1/commitments/{id}/pay` — Marks commitment paid, records linked expense transaction, and advances recurring due date.

### Budgets & Savings
- `GET /api/v1/budgets?month=YYYY-MM` / `GET /api/v1/budgets/status?month=YYYY-MM` / `POST /api/v1/budgets` / `PUT /api/v1/budgets/{id}` / `DELETE /api/v1/budgets/{id}`
- `GET /api/v1/savings` / `POST /api/v1/savings/goals` / `PUT /api/v1/savings/goals/{id}` / `DELETE /api/v1/savings/goals/{id}`
- `POST /api/v1/savings/contributions` — Log `reserve` (earmarked inside main account) or `external_transfer` (creates linked outflow transaction).

### Reports & CSV Export
- `GET /api/v1/reports?months=6` — Multi-month Income/Expense/Savings trend, category breakdown, and average savings rate.
- `GET /api/v1/reports/export.csv` — Streams authenticated user's ledger as CSV.

### AI Accountant
- `GET /api/v1/ai/status` — Reports whether `LLM_API_KEY` is configured (`llm_tool_calling` vs `deterministic_fallback`).
- `GET /api/v1/ai/conversations` / `GET /api/v1/ai/conversations/{id}/messages` — Thread history.
- `POST /api/v1/ai/chat` — Sends message through LLM tool-calling loop or deterministic Financial Engine router.
- `POST /api/v1/ai/confirm/{message_id}` (`{"decision": "confirm"|"reject"}`) — Commits or cancels pending AI-proposed writes.
