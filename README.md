# Balancio — Personal AI Accountant

**Balancio** is a privacy-first personal finance assistant and AI accountant built with Next.js, TypeScript, Tailwind CSS, FastAPI, Pydantic, and Supabase PostgreSQL. Designed with an Apple iOS-inspired **Liquid Glass** aesthetic over a **Midnight Navy (`#0D1B2A`)**, **Sage Green (`#778D7A`)**, **Warm Sand (`#D4C4A8`)**, and **Soft Ivory (`#F4F1DE`)** palette—with full light mode and mobile support.

---

## Key Capabilities

- **Deterministic Financial Engine (`Decimal`)**: Computes Available Balance (`Opening Balance + Total Income - Total Expenses & Deductions`), Today's Spending, Monthly Spending, Average Monthly Spending, Net Monthly Savings, Reserved Commitments, Protected Savings, Payday Countdown, and Daily Safe-to-Spend without floating-point drift or double-counting.
- **Income, Expenses & Deductions**: Record salary credits, expenses, and bank/loan deductions with custom categories, search, type/category/month/date-range filters, edit modals, and delete confirmations.
- **Budgets, Commitments & Savings Planner**: Monthly category spending limits with warning/exceeded alerts, recurring bill tracking with one-click payment linking, and protected savings goals.
- **Integrated AI Accountant**: Grounded in live database records via Pydantic-validated backend tools (`get_financial_summary`, `calculate_safe_spending`, `check_affordability`, `get_budget_status`, `analyze_spending`, `list_upcoming_commitments`, `plan_salary_allocation`, `add_transaction`). Supports **Google Gemini Free Tier** (`GEMINI_API_KEYS` multi-key automatic rotation & free-model failover when a key is dead or hits a `429` quota limit) as well as OpenAI-compatible APIs, and falls back gracefully to Deterministic Tool Mode when no keys are set.
- **Analytics & CSV Export**: 6-month Income vs. Expense trends, category breakdown charts (Recharts), savings rate tracking, and authenticated CSV export.
- **Multi-User Ready Security**: Supabase Auth JWT verification, user-scoped SQL queries, PostgreSQL Row Level Security (RLS), and explicit Demo Mode isolation (`is_demo`).

---

## Tech Stack

- **Frontend**: Next.js 15, React 19, TypeScript, Tailwind CSS, shadcn/ui primitives, Recharts, Lucide Icons
- **Backend**: Python 3.10+, FastAPI, Pydantic v2, `psycopg` (PostgreSQL), SQLite (local fallback)
- **Database & Auth**: Supabase PostgreSQL + Supabase Auth (with local single-user mode when Supabase env vars are omitted)
- **Testing**: Pytest & Playwright

---

## Quick Start (Local Development)

### 1. Environment Configuration
```bash
cp .env.example .env
```
> **Optional for local testing**: Balancio runs immediately out-of-the-box in local mode (`backend/data/personal_accountant.db` + Deterministic AI Tool Mode) even before adding Supabase or LLM keys.

### 2. Run Backend (FastAPI)
```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### 3. Run Frontend (Next.js)
```bash
cd frontend
npm install
npm run dev
```
Open **http://localhost:3000** in your browser.

---

## Testing

```bash
# Backend unit & API integration tests
cd backend
PYTHONPATH=. pytest -v

# Frontend typecheck, lint & production build
cd frontend
npm run typecheck && npm run lint && npm run build

# End-to-end Playwright suite (with backend & frontend running)
npx --prefix frontend playwright test --config=frontend/playwright.config.ts
```

---

## Documentation
- [System Architecture](docs/ARCHITECTURE.md)
- [REST API Reference](docs/API.md)
- [Production Deployment Guide](docs/DEPLOYMENT.md)
- [Database Migrations](supabase/migrations/)
