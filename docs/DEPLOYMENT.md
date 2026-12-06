# Balancio — Production Deployment Guide

## 1. Supabase Setup (Database & Authentication)

1. Create a Supabase project at https://supabase.com.
2. In **SQL Editor**, run the migrations strictly in order:
   - `supabase/migrations/0001_initial_schema.sql`
   - `supabase/migrations/0002_rls_policies.sql`
   - `supabase/migrations/0003_deductions_and_categories.sql`
   - *(Optional)* `supabase/seed.sql` (provisions default category helper)
3. Copy your credentials from **Project Settings -> API** and **Database**:
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`
   - `DATABASE_URL` (PostgreSQL connection string)
4. In **Authentication -> URL Configuration**, add your production frontend URL (e.g. `https://balancio.yourdomain.com`) to **Site URL** and **Redirect URLs**.

---

## 2. Environment Variables

### Backend (Server-Only Secrets)
Set these in your backend host (Render, Railway, Fly.io, Cloud Run, or Docker `.env`):
```env
APP_ENV=production
BACKEND_HOST=0.0.0.0
BACKEND_PORT=8000
CORS_ORIGINS=https://your-frontend-domain.com
DATABASE_URL=postgresql://...
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
SUPABASE_JWT_SECRET=your-jwt-secret
LLM_PROVIDER=openai
LLM_MODEL=gpt-4o-mini
LLM_API_KEY=sk-...
```

### Frontend (Public Variables Only)
Set these in Vercel / Netlify / Docker build args:
```env
NEXT_PUBLIC_API_URL=https://api.yourdomain.com
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```
> **Never** expose `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `DATABASE_URL`, or `LLM_API_KEY` to `NEXT_PUBLIC_*` variables.

---

## 3. Deploy with Docker Compose

```bash
cp .env.example .env
# Fill in production secrets in .env
docker compose up -d --build
```

---

## 4. Split Cloud Deployment (Recommended)

- **Frontend (Vercel)**:
  - Root Directory: `frontend`
  - Build Command: `npm run build`
  - Environment Variables: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- **Backend (Render / Railway / Cloud Run)**:
  - Root Directory: `backend`
  - Dockerfile: `backend/Dockerfile` (or start command `uvicorn app.main:app --host 0.0.0.0 --port 8000`)
  - Health Check Path: `/api/v1/health`

---

## 5. Production Security Checklist
- [x] `APP_ENV=production` disables Swagger `/docs` and enforces `SUPABASE_JWT_SECRET` (fail-closed)
- [x] PostgreSQL Row Level Security enabled on all 10 tables (`0002_rls_policies.sql`)
- [x] Security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`)
- [x] `CORS_ORIGINS` restricted strictly to your frontend origin(s)
- [x] `.env`, `*.db`, `node_modules/`, and `.next/` excluded via `.gitignore`
