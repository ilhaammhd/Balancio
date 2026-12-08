# Balancio — Android App & Deployment Guide

## 0. Standalone Android Mobile App (`Balancio.apk` — $0 Forever, No Website Needed)

Balancio ships as a **100% On-Phone Standalone Android App** (`frontend/android` via Capacitor + on-device IndexedDB/LocalStorage vault + exact paise financial engine + direct on-phone multi-key Gemini AI failover). **No website, no Vercel, no Render, and no Supabase server are required.**

### Direct 1-Tap Download & Install on Android
1. Open **https://github.com/ilhaammhd/Balancio/releases/latest** on your Android phone.
2. Tap **`Balancio.apk`** to download and open it to install.
3. Optional: In the app, go to **Settings -> On-Phone Vault & AI Keys** and paste 1 or more comma-separated free Google AI Studio (`GEMINI_API_KEYS`) keys for conversational AI (stored strictly inside your phone).

### Build `Balancio.apk` Locally (Requires Node 20 + Java 21 + Android SDK)
```bash
cd frontend
npm ci
npm run build:mobile
npx cap sync android
cd android && ./gradlew assembleDebug
# Output APK: frontend/android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 1. Optional Cloud Stack: Supabase Setup (Database & Authentication)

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
LLM_PROVIDER=gemini
LLM_MODEL=gemini-2.5-flash
# Comma-separated free Google AI Studio keys — rotates automatically if one dies or hits 429 quota
GEMINI_API_KEYS=AIzaSyKey1...,AIzaSyKey2...,AIzaSyKey3...
GEMINI_FALLBACK_MODELS=gemini-2.5-flash-lite,gemini-2.0-flash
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

## 4. Deploy Directly from GitHub (`ilhaammhd/Balancio`)

> **Why not GitHub Pages alone?** GitHub Pages only hosts static HTML/JS files and cannot run Python FastAPI, PostgreSQL queries, Supabase JWT verification, or server-side LLM API calls without exposing secrets. Instead, GitHub hosts your code, runs CI checks (`.github/workflows/ci.yml`), publishes Docker images to GitHub Container Registry (`.github/workflows/docker-ghcr.yml`), and auto-deploys to Vercel + Render:

- **Frontend on Vercel (Free Tier)**:
  1. Go to https://vercel.com/new and import `ilhaammhd/Balancio`.
  2. Set **Root Directory** to `frontend`.
  3. Add Environment Variables:
     - `NEXT_PUBLIC_API_URL` = your Render backend URL (e.g. `https://balancio-api.onrender.com`)
     - `NEXT_PUBLIC_SUPABASE_URL` = your Supabase Project URL
     - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = your Supabase Anon Key
  4. Click **Deploy**. Every push to `main` auto-deploys.

- **Backend on Render (Free Tier via `render.yaml`)**:
  1. Go to https://dashboard.render.com/blueprints and connect `ilhaammhd/Balancio`.
  2. Render detects `render.yaml` (`backend/Dockerfile`, health check `/api/v1/health`).
  3. Fill in the prompted secrets (`CORS_ORIGINS` set to your Vercel URL, `DATABASE_URL`, `SUPABASE_*`, and optional `LLM_API_KEY`).
  4. Click **Apply**.

---

## 5. Production Security Checklist
- [x] `APP_ENV=production` disables Swagger `/docs` and enforces `SUPABASE_JWT_SECRET` (fail-closed)
- [x] PostgreSQL Row Level Security enabled on all 10 tables (`0002_rls_policies.sql`)
- [x] Security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`)
- [x] `CORS_ORIGINS` restricted strictly to your frontend origin(s)
- [x] `.env`, `*.db`, `node_modules/`, and `.next/` excluded via `.gitignore`

---

## 6. Install as a Mobile App on iPhone & Android ($0/month PWA)

Balancio ships with a built-in Web App Manifest (`/manifest.webmanifest`), monochrome icons (`/icons/*`), an offline-resilient service worker (`/sw.js`), and full-screen standalone notch safe-areas.

### Install on Android (Chrome)
1. Deploy your frontend to Vercel (HTTPS is required by mobile browsers for PWA installation) and open your URL in **Chrome**.
2. Tap **Install** in the top header (or open **Settings -> Mobile App -> Install Balancio App**, or tap Chrome's **⋮ -> Install app**).
3. Balancio appears on your Android home screen and app drawer and launches full-screen without browser bars.

### Install on iPhone / iPad (Safari)
1. Open your deployed HTTPS Vercel URL in **Safari**.
2. Tap the **Share** icon at the bottom of Safari.
3. Scroll down and tap **Add to Home Screen**, then tap **Add**.
4. Open **Balancio** from your iPhone home screen for native full-screen black-translucent status bar and bottom navigation.
