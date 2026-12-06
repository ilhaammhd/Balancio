# Personal Accountant — Staged Implementation Plan

## Stage 1: Foundation, Architecture & Database Schema
- [x] Inspect workspace and establish clean monorepo structure (`frontend/`, `backend/`, `supabase/`, `docs/`)
- [x] Author system architecture (`docs/ARCHITECTURE.md`) and staged plan (`docs/IMPLEMENTATION_PLAN.md`)
- [x] Configure FastAPI backend skeleton (`backend/app/`) with Pydantic settings, CORS, security foundation, and `/api/v1/health`
- [x] Configure Next.js + TypeScript + Tailwind CSS + shadcn/ui foundation (`frontend/`) with dark-first fintech theme and light mode support
- [x] Design and write PostgreSQL schema migrations (`0001_initial_schema.sql`), RLS policies (`0002_rls_policies.sql`), and explicit demo seed template (`seed.sql`)

## Stage 2: Deterministic Financial Engine & Core CRUD APIs
- [x] Implement deterministic `FinancialEngine` service in Python using `Decimal` arithmetic (`backend/app/services/financial_engine.py`)
- [x] Write comprehensive Pytest unit tests for the Financial Engine (`backend/tests/test_financial_engine.py`)
- [x] Implement Supabase JWT verification & dual repository layer (`PostgresFinanceRepository` for Supabase PostgreSQL + `LocalSQLiteRepository` for local mode)
- [x] Build authenticated CRUD & reporting endpoints for Profiles/Onboarding, Categories, Income, Transactions, Budgets, Commitments, Savings Goals & Contributions, Reports & CSV Export (`backend/app/api/v1/`)

## Stage 3: 3-Zone Fintech UI Redesign & Interactive Pages
- [x] **3-Zone Desktop Layout** (`frontend/src/components/layout/app-shell.tsx`): Left Sidebar (Overview, My Finances, Transactions, Budget Manager, Savings Planner, Financial Reports, Settings), Center Workspace, and Right Integrated AI Accountant Panel
- [x] **Overview Dashboard** (`frontend/src/app/page.tsx`): Available Balance hero + sparkline, Monthly Income, Total Expenses, Reserved Money, Savings, Monthly Spending Donut Chart (Recharts), Savings Progress + Integrated Insights, Daily Safe to Spend, Days Until Payday, Upcoming Commitments, Recent Transactions
- [x] **My Finances** (`frontend/src/app/finances/page.tsx`): Salary receipts, fixed commitments CRUD + Mark Paid, and Safe-Spend Audit Breakdown
- [x] **Transactions** (`frontend/src/app/transactions/page.tsx`): Add, edit, delete with confirmation, search, and category/type/month filters
- [x] **Budget Manager** (`frontend/src/app/budgets/page.tsx`): Category limits, utilization progress, remaining amounts, warning/exceeded indicators
- [x] **Savings Planner** (`frontend/src/app/savings/page.tsx`): Goals CRUD, target dates, progress bars, manual reserve/transfer contributions
- [x] **Financial Reports** (`frontend/src/app/reports/page.tsx`): Recharts Income vs. Expense vs. Savings trends, category breakdown, savings rate, CSV download
- [x] **Settings & Auth** (`frontend/src/app/settings/page.tsx`, `frontend/src/app/auth/page.tsx`): Profile, currency, salary schedule, theme, AI status, explicit Demo Mode isolation, and Supabase Auth UI

## Stage 4: AI Accountant & Tool Calling
- [x] Implement Pydantic-validated AI tools (`backend/app/services/ai_accountant.py`) with OpenAI/compatible LLM loop + Deterministic Tool Fallback when `LLM_API_KEY` is unset
- [x] Implement confirmation workflow before writing AI-proposed transactions (`POST /api/v1/ai/confirm/{message_id}`)
- [x] Build persistent `ai_conversations` & `ai_messages` integrated right-side panel (`frontend/src/components/ai/ai-panel.tsx`)

## Stage 5: Verification & Testing
- [x] Backend unit & integration tests (`pytest`: 7/7 passing)
- [x] Frontend TypeScript (`tsc --noEmit`), ESLint (`next lint`), and Next.js production build (`next build`)
- [x] End-to-end Playwright browser test (`frontend/tests/app.spec.ts`)
- [ ] Apply migrations to your live Supabase project & populate `.env` when ready for cloud persistence/multi-user auth
