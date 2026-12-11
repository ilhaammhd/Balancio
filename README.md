# Balancio — Personal AI Accountant (Android App)

Balancio is a private, offline-first personal finance app for Android. All your
money data stays on your phone — there is no server, no account, and no hosting cost.

## Features

- **Safe-to-spend engine** — live balance, bills reserved before payday, daily safe allowance, and the 60 / 30 / 10 rule (10% monthly savings).
- **Wallets & credit cards** — separate Bank/UPI, Cash, Digital Wallet, and Credit Card balances, transfers, and card bill payoffs with no double-counting.
- **Lend, borrow & split** — friend IOUs, group bill splitting, partial settlements, and reminders.
- **Budgets, bills & savings goals** — category limits, recurring bills, and protected savings.
- **"Can I afford this?" & EMI simulator**.
- **AI accountant** — works offline from your ledger; add free Gemini API keys (with automatic failover) for smarter answers.
- **Quantum-Shield security** — PIN/biometric app lock, AES-256-GCM encrypted backups, screen-capture shield.
- **In-app updates** — checks GitHub Releases and downloads new builds through Android's DownloadManager.

## Project layout

```
frontend/
  src/app/                 App screens (Next.js static export)
  src/components/          UI, layout, finance, security, settings components
  src/lib/api.ts           App data API (on-device only)
  src/lib/on-device/       Ledger vault, financial engine, AI engine
  src/lib/security/        Encryption, app lock, biometrics
  android/                 Capacitor Android project (native updater plugin)
.github/workflows/         CI checks + signed release APK build
```

## Development

```bash
cd frontend
npm install
npm run dev          # desktop simulator at http://localhost:3000
npm run typecheck
npm run lint
```

## Building the APK

Every push to `main` builds a signed release APK with GitHub Actions and publishes it to the
[`android-latest` release](https://github.com/ilhaammhd/Balancio/releases/tag/android-latest).

To build locally:

```bash
cd frontend
npm run build:mobile
npx cap sync android
cd android && ./gradlew assembleRelease
```
