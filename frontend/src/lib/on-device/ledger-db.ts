import {
  addDaysIso,
  advanceCommitmentDueDate,
  calculateFinancialSnapshot,
  computeWalletSummaries,
  fromCents,
  generateSpendingAndInvestmentPlan,
  makeIsoDate,
  parsePeriodMonth,
  toCents,
  todayIsoDate,
} from "@/lib/on-device/financial-engine";
import type {
  AIConversation,
  AIMessage,
  Budget,
  BudgetStatusItem,
  Category,
  CategorySpendItem,
  Commitment,
  DashboardData,
  IncomeRecord,
  MonthlyReportPoint,
  PeerDebt,
  PeerDebtSettlement,
  PendingActionPayload,
  Profile,
  ReportsData,
  SavingsContribution,
  SavingsGoal,
  SmartFinancialPlan,
  Transaction,
  WalletAccount,
  WalletKind,
  WalletSummaryItem,
  WalletTransfer,
} from "@/lib/types";

const STORAGE_KEY = "balancio_vault_v1";
const IDB_NAME = "balancio_native_idb";
const IDB_STORE = "vault";

export interface OnDeviceVault {
  version: number;
  profile: Profile;
  demo_starting_balance: string;
  categories: Category[];
  transactions: Transaction[];
  income_records: IncomeRecord[];
  budgets: Budget[];
  commitments: Commitment[];
  savings_goals: SavingsGoal[];
  savings_contributions: SavingsContribution[];
  peer_debts: PeerDebt[];
  wallets: WalletAccount[];
  wallet_transfers: WalletTransfer[];
  ai_conversations: AIConversation[];
  ai_messages: AIMessage[];
}

const DEFAULT_CATEGORIES_SEED: Array<{
  name: string;
  kind: "expense" | "income" | "both";
  color: string;
  icon: string;
}> = [
  { name: "Salary", kind: "income", color: "#10B981", icon: "wallet" },
  { name: "Other Income", kind: "income", color: "#34D399", icon: "plus-circle" },
  { name: "Food", kind: "expense", color: "#EC4899", icon: "utensils" },
  { name: "Travel", kind: "expense", color: "#8B5CF6", icon: "car" },
  { name: "Shopping", kind: "expense", color: "#6366F1", icon: "shopping-bag" },
  { name: "Bills", kind: "expense", color: "#F59E0B", icon: "receipt" },
  { name: "Rent", kind: "expense", color: "#0EA5E9", icon: "home" },
  { name: "Healthcare", kind: "expense", color: "#14B8A6", icon: "heart-pulse" },
  { name: "Subscriptions", kind: "expense", color: "#A855F7", icon: "repeat" },
  { name: "Loan Repayment", kind: "expense", color: "#EF4444", icon: "landmark" },
  { name: "Bank Charges", kind: "expense", color: "#64748B", icon: "credit-card" },
  { name: "Other", kind: "both", color: "#64748B", icon: "circle-dot" },
];

export function uid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function createInitialVault(): OnDeviceVault {
  return {
    version: 1,
    profile: {
      id: "local-on-device-user",
      full_name: "",
      currency_code: "INR",
      currency_symbol: "₹",
      monthly_income_expected: null,
      salary_day: 1,
      next_payday: null,
      starting_balance: "0.00",
      starting_balance_as_of: null,
      monthly_savings_target: null,
      theme: "dark",
      onboarding_completed: false,
      demo_mode_enabled: false,
    },
    demo_starting_balance: "24500.00",
    categories: DEFAULT_CATEGORIES_SEED.map((c) => ({
      id: uid(),
      name: c.name,
      kind: c.kind,
      color: c.color,
      icon: c.icon,
      is_default: true,
    })),
    transactions: [],
    income_records: [],
    budgets: [],
    commitments: [],
    savings_goals: [],
    savings_contributions: [],
    peer_debts: [],
    wallets: [],
    wallet_transfers: [],
    ai_conversations: [],
    ai_messages: [],
  };
}

let memoryVault: OnDeviceVault | null = null;
let hydrationPromise: Promise<void> | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;
let flushScheduled = false;
let dirty = false;
let lifecycleListenersRegistered = false;

function hasIndexedDb(): boolean {
  return typeof window !== "undefined" && "indexedDB" in window;
}

/** Single shared IndexedDB connection for reads and writes. Resolves null if unavailable. */
function getDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    if (!hasIndexedDb()) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function mirrorToIndexedDb(serialized: string): void {
  if (!hasIndexedDb()) return;
  void getDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(serialized, STORAGE_KEY);
    } catch {
      // Ignore IndexedDB quota/privacy restrictions or closed connection
      dbPromise = null;
    }
  });
}

function readFromIndexedDb(): Promise<string | null> {
  return getDb().then(
    (db) =>
      new Promise<string | null>((resolve) => {
        if (!db) {
          resolve(null);
          return;
        }
        try {
          const tx = db.transaction(IDB_STORE, "readonly");
          const getReq = tx.objectStore(IDB_STORE).get(STORAGE_KEY);
          getReq.onsuccess = () => {
            resolve(
              typeof getReq.result === "string" && getReq.result
                ? getReq.result
                : null,
            );
          };
          getReq.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

/**
 * Hydrates the in-memory vault from IndexedDB when localStorage is empty.
 * Memoized: all concurrent callers await the same hydration, so nobody can
 * create (and mirror) an empty vault over the good IndexedDB copy.
 */
export function hydrateVaultFromIndexedDb(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (hydrationPromise) return hydrationPromise;
  hydrationPromise = (async () => {
    registerLifecycleFlush();
    if (memoryVault) return;
    let hasValidLocal = false;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as OnDeviceVault;
        hasValidLocal = Boolean(parsed && typeof parsed === "object" && parsed.profile);
      }
    } catch {
      hasValidLocal = false;
    }
    if (hasValidLocal || !hasIndexedDb()) return;

    const stored = await readFromIndexedDb();
    if (!stored || memoryVault) return;
    try {
      const parsed = JSON.parse(stored) as OnDeviceVault;
      if (parsed && typeof parsed === "object" && parsed.profile) {
        if (!Array.isArray(parsed.peer_debts)) parsed.peer_debts = [];
        if (!Array.isArray(parsed.wallets)) parsed.wallets = [];
        if (!Array.isArray(parsed.wallet_transfers)) parsed.wallet_transfers = [];
        memoryVault = parsed;
        try {
          window.localStorage.setItem(STORAGE_KEY, stored);
        } catch {
          // localStorage full; IDB remains the source of truth
        }
      }
    } catch {
      // ignore corrupt snapshot
    }
  })();
  return hydrationPromise;
}

export function loadVault(): OnDeviceVault {
  if (memoryVault) return memoryVault;
  if (typeof window === "undefined") {
    return createInitialVault();
  }
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as OnDeviceVault;
      if (parsed && typeof parsed === "object" && parsed.profile) {
        if (!Array.isArray(parsed.peer_debts)) parsed.peer_debts = [];
        if (!Array.isArray(parsed.wallets)) parsed.wallets = [];
        if (!Array.isArray(parsed.wallet_transfers)) parsed.wallet_transfers = [];
        memoryVault = parsed;
        return parsed;
      }
    } catch {
      // corrupt local copy — fall through without persisting
    }
    // Raw exists but is corrupt: keep a fresh vault in memory only so we never
    // overwrite the (possibly good) IndexedDB mirror with empty data.
    const memOnly = createInitialVault();
    memoryVault = memOnly;
    return memOnly;
  }
  // Genuine first launch (nothing stored at all) — safe to persist.
  const fresh = createInitialVault();
  saveVault(fresh);
  return fresh;
}

function writeThrough(vault: OnDeviceVault): void {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(vault);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Quota exceeded: drop the stale local copy so the next launch hydrates
    // from IndexedDB instead of an outdated snapshot.
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  mirrorToIndexedDb(serialized);
}

/** Synchronously persists any pending vault changes. */
export function flushVault(): void {
  flushScheduled = false;
  if (!dirty || !memoryVault) return;
  dirty = false;
  writeThrough(memoryVault);
}

function registerLifecycleFlush(): void {
  if (lifecycleListenersRegistered || typeof window === "undefined") return;
  if (typeof document === "undefined") return;
  lifecycleListenersRegistered = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushVault();
  });
  window.addEventListener("pagehide", () => flushVault());
}

/**
 * Updates the in-memory vault immediately and coalesces persistence into a
 * single flush per microtask tick (one stringify + localStorage + IDB put).
 */
export function saveVault(vault: OnDeviceVault): void {
  memoryVault = vault;
  if (typeof window === "undefined") return;
  registerLifecycleFlush();
  dirty = true;
  if (flushScheduled) return;
  flushScheduled = true;
  queueMicrotask(flushVault);
}

function nextOccurrenceForDay(day: number, refIso: string): string {
  const [y, m] = refIso.slice(0, 10).split("-").map(Number);
  const cand = makeIsoDate(y, m, day);
  if (cand >= refIso) return cand;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return makeIsoDate(ny, nm, day);
}

function activeProfileView(vault: OnDeviceVault): Profile {
  if (vault.profile.demo_mode_enabled) {
    return {
      ...vault.profile,
      currency_code: "INR",
      currency_symbol: "₹",
      monthly_income_expected: "85000.00",
      salary_day: 1,
      starting_balance: vault.demo_starting_balance || "24500.00",
      starting_balance_as_of: null,
      monthly_savings_target: "8500.00",
    };
  }
  return { ...vault.profile };
}

function seedDemoPeerDebts(vault: OnDeviceVault): void {
  if (!Array.isArray(vault.peer_debts)) vault.peer_debts = [];
  if (vault.peer_debts.some((d) => d.is_demo)) return;
  const today = todayIsoDate();
  const nowIso = new Date().toISOString();
  vault.peer_debts.push(
    {
      id: uid(),
      person_name: "Rahul",
      direction: "lent",
      principal_amount: "1200.00",
      settled_amount: "0.00",
      remaining_amount: "1200.00",
      currency_code: "INR",
      created_on: today,
      due_date: addDaysIso(today, 2),
      reason: "Weekend dinner split (1/3)",
      status: "pending",
      settled_on: null,
      affect_cash_balance: true,
      split_group_id: null,
      settlements: [],
      is_demo: true,
      created_at: nowIso,
    },
    {
      id: uid(),
      person_name: "Ameen",
      direction: "borrowed",
      principal_amount: "500.00",
      settled_amount: "0.00",
      remaining_amount: "500.00",
      currency_code: "INR",
      created_on: today,
      due_date: addDaysIso(today, 3),
      reason: "Airport cab share",
      status: "pending",
      settled_on: null,
      affect_cash_balance: false,
      split_group_id: null,
      settlements: [],
      is_demo: true,
      created_at: nowIso,
    },
  );
}

function ensureModeWallets(vault: OnDeviceVault, isDemo: boolean): WalletAccount[] {
  if (!Array.isArray(vault.wallets)) vault.wallets = [];
  if (!Array.isArray(vault.wallet_transfers)) vault.wallet_transfers = [];
  const existing = vault.wallets.filter((w) => w.is_demo === isDemo);
  if (existing.length > 0) return existing;

  const nowIso = new Date().toISOString();
  if (isDemo) {
    const demoWallets: WalletAccount[] = [
      {
        id: uid(),
        name: "Primary Bank / UPI",
        kind: "bank",
        opening_balance: "22000.00",
        credit_limit: null,
        due_day: null,
        is_default: true,
        is_demo: true,
        created_at: nowIso,
      },
      {
        id: uid(),
        name: "Cash Wallet",
        kind: "cash",
        opening_balance: "2500.00",
        credit_limit: null,
        due_day: null,
        is_default: false,
        is_demo: true,
        created_at: nowIso,
      },
      {
        id: uid(),
        name: "Credit Card",
        kind: "credit_card",
        opening_balance: "0.00",
        credit_limit: "75000.00",
        due_day: 5,
        is_default: false,
        is_demo: true,
        created_at: nowIso,
      },
    ];
    vault.wallets.push(...demoWallets);
    return demoWallets;
  }

  const realWallets: WalletAccount[] = [
    {
      id: uid(),
      name: "Primary Bank / UPI",
      kind: "bank",
      opening_balance: vault.profile.starting_balance || "0.00",
      credit_limit: null,
      due_day: null,
      is_default: true,
      is_demo: false,
      created_at: nowIso,
    },
    {
      id: uid(),
      name: "Cash Wallet",
      kind: "cash",
      opening_balance: "0.00",
      credit_limit: null,
      due_day: null,
      is_default: false,
      is_demo: false,
      created_at: nowIso,
    },
    {
      id: uid(),
      name: "Credit Card",
      kind: "credit_card",
      opening_balance: "0.00",
      credit_limit: "50000.00",
      due_day: 5,
      is_default: false,
      is_demo: false,
      created_at: nowIso,
    },
  ];
  vault.wallets.push(...realWallets);
  return realWallets;
}

function syncStartingBalanceFromWallets(vault: OnDeviceVault, isDemo: boolean): void {
  const modeWallets = ensureModeWallets(vault, isDemo);
  let netCents = 0;
  for (const w of modeWallets) {
    const c = toCents(w.opening_balance);
    if (w.kind === "credit_card") netCents -= c;
    else netCents += c;
  }
  if (isDemo) {
    vault.demo_starting_balance = fromCents(netCents);
  } else {
    vault.profile.starting_balance = fromCents(netCents);
  }
}

function syncDefaultWalletFromStartingBalance(
  vault: OnDeviceVault,
  isDemo: boolean,
  targetStartingCents: number,
): void {
  const modeWallets = ensureModeWallets(vault, isDemo);
  const def =
    modeWallets.find((w) => w.is_default && w.kind !== "credit_card") ||
    modeWallets.find((w) => w.kind !== "credit_card") ||
    modeWallets[0];
  if (!def) return;
  let otherNet = 0;
  for (const w of modeWallets) {
    if (w.id === def.id) continue;
    const c = toCents(w.opening_balance);
    if (w.kind === "credit_card") otherNet -= c;
    else otherNet += c;
  }
  def.opening_balance = fromCents(
    def.kind === "credit_card"
      ? otherNet - targetStartingCents
      : targetStartingCents - otherNet,
  );
}

function resolveWalletForMode(
  vault: OnDeviceVault,
  isDemo: boolean,
  walletIdOrName?: string | null,
): WalletAccount {
  const modeWallets = ensureModeWallets(vault, isDemo);
  if (walletIdOrName) {
    const q = walletIdOrName.trim().toLowerCase();
    const byId = modeWallets.find((w) => w.id === walletIdOrName);
    if (byId) return byId;
    const byName = modeWallets.find((w) => w.name.toLowerCase() === q);
    if (byName) return byName;
    if (/\bcredit\s*card|\bcc\b|\bcard\b/i.test(q)) {
      const cc = modeWallets.find((w) => w.kind === "credit_card");
      if (cc) return cc;
    }
    if (/\bcash\b/i.test(q)) {
      const cash = modeWallets.find((w) => w.kind === "cash");
      if (cash) return cash;
    }
  }
  return (
    modeWallets.find((w) => w.is_default && w.kind !== "credit_card") ||
    modeWallets.find((w) => w.kind !== "credit_card") ||
    modeWallets[0]
  );
}

function seedDemoRecords(vault: OnDeviceVault): void {
  seedDemoPeerDebts(vault);
  const demoWallets = ensureModeWallets(vault, true);
  const bankW = demoWallets.find((w) => w.kind === "bank") || demoWallets[0];
  const cashW = demoWallets.find((w) => w.kind === "cash") || bankW;
  const cardW = demoWallets.find((w) => w.kind === "credit_card") || bankW;
  const hasDemo = vault.transactions.some((t) => t.is_demo);
  if (hasDemo) {
    // Backfill wallet tags on existing demo transactions if missing
    for (const tx of vault.transactions) {
      if (!tx.is_demo || tx.wallet_id) continue;
      if (tx.category_name === "Shopping") {
        tx.wallet_id = cardW.id;
        tx.wallet_name = cardW.name;
      } else if (tx.category_name === "Travel") {
        tx.wallet_id = cashW.id;
        tx.wallet_name = cashW.name;
      } else {
        tx.wallet_id = bankW.id;
        tx.wallet_name = bankW.name;
      }
    }
    return;
  }

  const today = todayIsoDate();
  const pm = today.slice(0, 7);
  const nowIso = new Date().toISOString();

  const salaryTxId = uid();
  const demoTxs: Transaction[] = [
    {
      id: salaryTxId,
      type: "income",
      amount: "85000.00",
      currency_code: "INR",
      category_id: null,
      category_name: "Salary",
      occurred_on: `${pm}-01`,
      merchant: "Monthly Salary Credit",
      notes: "Sample monthly salary",
      source: "demo",
      is_demo: true,
      created_at: nowIso,
    },
    {
      id: uid(),
      type: "expense",
      amount: "18000.00",
      currency_code: "INR",
      category_id: null,
      category_name: "Rent",
      occurred_on: `${pm}-02`,
      merchant: "Apartment Rent",
      notes: "Monthly house rent",
      source: "demo",
      is_demo: true,
      created_at: nowIso,
    },
    {
      id: uid(),
      type: "expense",
      amount: "6450.00",
      currency_code: "INR",
      category_id: null,
      category_name: "Food",
      occurred_on: today,
      merchant: "Groceries & Dining",
      notes: "Fresh groceries and dining",
      source: "demo",
      is_demo: true,
      created_at: nowIso,
    },
    {
      id: uid(),
      type: "expense",
      amount: "3200.00",
      currency_code: "INR",
      category_id: null,
      category_name: "Travel",
      occurred_on: today,
      merchant: "Metro & Cab",
      notes: "City commute",
      source: "demo",
      is_demo: true,
      created_at: nowIso,
    },
    {
      id: uid(),
      type: "expense",
      amount: "5800.00",
      currency_code: "INR",
      category_id: null,
      category_name: "Shopping",
      occurred_on: today,
      merchant: "Apparel & Essentials",
      notes: "Sample discretionary purchase",
      source: "demo",
      is_demo: true,
      created_at: nowIso,
    },
  ];

  vault.transactions.push(
    ...demoTxs.map((tx) => {
      if (tx.category_name === "Shopping") {
        return { ...tx, wallet_id: cardW.id, wallet_name: cardW.name };
      }
      if (tx.category_name === "Travel") {
        return { ...tx, wallet_id: cashW.id, wallet_name: cashW.name };
      }
      return { ...tx, wallet_id: bankW.id, wallet_name: bankW.name };
    }),
  );
  vault.income_records.push({
    id: uid(),
    source_name: "Primary Salary",
    expected_amount: "85000.00",
    amount: "85000.00",
    currency_code: "INR",
    received_date: `${pm}-01`,
    status: "received",
    is_recurring_salary: true,
    transaction_id: salaryTxId,
    notes: "Sample salary record",
    is_demo: true,
  });

  vault.commitments.push(
    {
      id: uid(),
      title: "Electricity & Broadband",
      amount: "2600.00",
      currency_code: "INR",
      category_name: "Bills",
      due_day: 25,
      next_due_date: nextOccurrenceForDay(25, today),
      frequency: "monthly",
      status: "upcoming",
      last_paid_date: null,
      last_transaction_id: null,
      reserve_in_safe_spend: true,
      notes: "Reserved before payday",
      is_demo: true,
    },
    {
      id: uid(),
      title: "Education / Gadget EMI",
      amount: "6500.00",
      currency_code: "INR",
      category_name: "Loan Repayment",
      due_day: 28,
      next_due_date: nextOccurrenceForDay(28, today),
      frequency: "monthly",
      status: "upcoming",
      last_paid_date: null,
      last_transaction_id: null,
      reserve_in_safe_spend: true,
      notes: "Auto-debit EMI",
      is_demo: true,
    },
  );

  vault.budgets.push(
    {
      id: uid(),
      category_name: "Food",
      period_month: `${pm}-01`,
      limit_amount: "10000.00",
      currency_code: "INR",
      alert_threshold_pct: "80.00",
      notes: null,
      is_demo: true,
    },
    {
      id: uid(),
      category_name: "Shopping",
      period_month: `${pm}-01`,
      limit_amount: "7000.00",
      currency_code: "INR",
      alert_threshold_pct: "80.00",
      notes: null,
      is_demo: true,
    },
  );

  const goalId = uid();
  vault.savings_goals.push({
    id: goalId,
    name: "Emergency Fund (3 Months)",
    target_amount: "150000.00",
    current_amount: "45000.00",
    currency_code: "INR",
    target_date: null,
    monthly_contribution_target: "8500.00",
    is_protected: true,
    status: "active",
    progress_pct: "30.00",
    notes: "Protected liquid emergency buffer (10% monthly savings)",
    is_demo: true,
  });
  vault.savings_contributions.push({
    id: uid(),
    goal_id: goalId,
    amount: "8500.00",
    contributed_on: `${pm}-03`,
    allocation_type: "reserve",
    transaction_id: null,
    notes: "Monthly protected reserve",
    is_demo: true,
  });
}

function clearDemoRecords(vault: OnDeviceVault): void {
  vault.transactions = vault.transactions.filter((x) => !x.is_demo);
  vault.income_records = vault.income_records.filter((x) => !x.is_demo);
  vault.budgets = vault.budgets.filter((x) => !x.is_demo);
  vault.commitments = vault.commitments.filter((x) => !x.is_demo);
  vault.savings_goals = vault.savings_goals.filter((x) => !x.is_demo);
  vault.savings_contributions = vault.savings_contributions.filter((x) => !x.is_demo);
  vault.peer_debts = (vault.peer_debts || []).filter((x) => !x.is_demo);
  vault.wallets = (vault.wallets || []).filter((x) => !x.is_demo);
  vault.wallet_transfers = (vault.wallet_transfers || []).filter((x) => !x.is_demo);
  vault.demo_starting_balance = "24500.00";
}

function computeGoalProgressPct(currentStr: string, targetStr: string): string {
  const cur = Math.max(0, toCents(currentStr));
  const tgt = Math.max(0, toCents(targetStr));
  if (tgt <= 0) return "0.00";
  return Math.min(100, (cur / tgt) * 100).toFixed(2);
}

/** Resolves a user-entered category name to a canonical name + id (case-insensitive). */
function resolveCategory(
  vault: OnDeviceVault,
  rawName: string | null | undefined,
): { category_id: string | null; category_name: string } {
  const catName = (rawName || "Other").trim() || "Other";
  const lower = catName.toLowerCase();
  const matchCat = vault.categories.find((c) => c.name.toLowerCase() === lower);
  return {
    category_id: matchCat?.id ?? null,
    category_name: matchCat?.name ?? catName,
  };
}

function sortPeerDebts(items: PeerDebt[]): PeerDebt[] {
  return [...items]
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "pending" ? -1 : 1;
      if (a.status === "pending") {
        if (a.due_date && b.due_date && a.due_date !== b.due_date) {
          return a.due_date.localeCompare(b.due_date);
        }
        if (a.due_date && !b.due_date) return -1;
        if (!a.due_date && b.due_date) return 1;
      }
      if (b.created_on !== a.created_on) return b.created_on.localeCompare(a.created_on);
      return b.created_at.localeCompare(a.created_at);
    })
    .map((d) => ({
      ...d,
      settlements: Array.isArray(d.settlements)
        ? d.settlements.map((s) => ({ ...s }))
        : [],
    }));
}

/** Builds the active-mode (demo vs real) snapshot directly from the vault. */
function buildActiveSnapshot(vault: OnDeviceVault, month?: string) {
  const isDemo = vault.profile.demo_mode_enabled;
  if (isDemo) {
    seedDemoPeerDebts(vault);
  }
  const wallets = ensureModeWallets(vault, isDemo);
  const walletTransfers = (vault.wallet_transfers || []).filter(
    (x) => x.is_demo === isDemo,
  );
  const profile = activeProfileView(vault);
  const txs = vault.transactions.filter((x) => x.is_demo === isDemo);
  const commitments = vault.commitments.filter((x) => x.is_demo === isDemo);
  const budgets = vault.budgets.filter((x) => x.is_demo === isDemo);
  const goals = vault.savings_goals
    .filter((x) => x.is_demo === isDemo)
    .map((g) => ({
      ...g,
      progress_pct: computeGoalProgressPct(g.current_amount, g.target_amount),
    }));
  const contribs = vault.savings_contributions.filter((x) => x.is_demo === isDemo);
  const peerDebts = sortPeerDebts(
    (vault.peer_debts || []).filter((x) => x.is_demo === isDemo),
  );
  const walletRollup = computeWalletSummaries({
    profile,
    wallets,
    walletTransfers,
    transactions: txs,
    peerDebts,
    periodMonthStr: month,
  });
  const snapshot = calculateFinancialSnapshot({
    profile,
    transactions: txs,
    commitments,
    budgets,
    savingsGoals: goals,
    savingsContributions: contribs,
    peerDebts,
    wallets,
    walletTransfers,
    periodMonthStr: month,
  });
  return {
    profile,
    txs,
    commitments,
    budgets,
    goals,
    contribs,
    peerDebts,
    wallets,
    walletTransfers,
    walletSummaries: walletRollup.summaries,
    snapshot,
  };
}

function compareTxDesc(a: Transaction, b: Transaction): number {
  if (b.occurred_on !== a.occurred_on) {
    return b.occurred_on.localeCompare(a.occurred_on);
  }
  return b.created_at.localeCompare(a.created_at);
}

/** O(N) top-K recent selector — avoids copying & sorting the entire ledger. */
function pickTopRecentTransactions(txs: Transaction[], k = 8): Transaction[] {
  if (txs.length <= k) {
    return [...txs].sort(compareTxDesc).map((t) => ({ ...t }));
  }
  const top: Transaction[] = [];
  for (const tx of txs) {
    if (top.length === k && compareTxDesc(tx, top[k - 1]) >= 0) {
      continue;
    }
    let pos = top.length;
    while (pos > 0 && compareTxDesc(tx, top[pos - 1]) < 0) {
      pos -= 1;
    }
    top.splice(pos, 0, tx);
    if (top.length > k) top.pop();
  }
  return top.map((t) => ({ ...t }));
}

function buildDashboard(vault: OnDeviceVault, month: string | undefined, aiConfigured: boolean) {
  const built = buildActiveSnapshot(vault, month);
  const { profile, txs, commitments, goals, peerDebts, walletSummaries, snapshot } = built;

  const recentTransactions = pickTopRecentTransactions(txs, 8);

  const upcomingCommitments = commitments
    .filter((c) => c.status === "upcoming")
    .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date))
    .map((c) => ({ ...c }));

  const hasRealRecords =
    vault.profile.onboarding_completed ||
    vault.transactions.some((x) => !x.is_demo) ||
    (vault.peer_debts || []).some((x) => !x.is_demo) ||
    (vault.wallet_transfers || []).some((x) => !x.is_demo) ||
    toCents(vault.profile.starting_balance) !== 0;

  const dash: DashboardData = {
    profile,
    snapshot,
    recent_transactions: recentTransactions,
    upcoming_commitments: upcomingCommitments,
    savings_goals: goals,
    peer_debts: peerDebts,
    wallet_summaries: walletSummaries,
    has_real_records: hasRealRecords,
    ai_configured: aiConfigured,
  };
  return { dash, built };
}

const BACKUP_ARRAY_KEYS = [
  "categories",
  "transactions",
  "income_records",
  "budgets",
  "commitments",
  "savings_goals",
  "savings_contributions",
  "peer_debts",
  "wallets",
  "wallet_transfers",
  "ai_conversations",
  "ai_messages",
] as const;

function validateBackup(parsed: unknown): OnDeviceVault {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid Balancio backup file: expected a JSON object.");
  }
  const obj = parsed as Record<string, unknown>;
  if (!obj.profile || typeof obj.profile !== "object" || Array.isArray(obj.profile)) {
    throw new Error("Invalid Balancio backup file: missing profile.");
  }
  for (const key of BACKUP_ARRAY_KEYS) {
    if (obj[key] === undefined || obj[key] === null) {
      obj[key] = [];
    } else if (!Array.isArray(obj[key])) {
      throw new Error(`Invalid Balancio backup file: "${key}" must be a list.`);
    }
  }
  const txs = obj.transactions as unknown[];
  txs.forEach((raw, idx) => {
    const t = raw as Partial<Transaction> | null;
    const label = `Invalid Balancio backup file: transaction #${idx + 1}`;
    if (!t || typeof t !== "object") throw new Error(`${label} is not an object.`);
    if (typeof t.id !== "string" || !t.id) throw new Error(`${label} has no id.`);
    if (typeof t.occurred_on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(t.occurred_on)) {
      throw new Error(`${label} has an invalid date (expected YYYY-MM-DD).`);
    }
    const amtNum =
      typeof t.amount === "number"
        ? t.amount
        : typeof t.amount === "string" && t.amount.trim() !== ""
          ? Number(t.amount)
          : Number.NaN;
    if (!Number.isFinite(amtNum)) throw new Error(`${label} has an invalid amount.`);
    if (t.type !== "income" && t.type !== "expense" && t.type !== "deduction") {
      throw new Error(`${label} has an invalid type.`);
    }
  });
  if (typeof obj.version !== "number") obj.version = 1;
  if (typeof obj.demo_starting_balance !== "string") obj.demo_starting_balance = "24500.00";
  return obj as unknown as OnDeviceVault;
}

export const onDeviceDb = {
  getProfile(): Profile {
    const vault = loadVault();
    return activeProfileView(vault);
  },

  updateProfile(payload: Partial<Profile>): Profile {
    const vault = loadVault();
    const p = vault.profile;
    if (payload.full_name !== undefined) p.full_name = payload.full_name;
    if (payload.currency_code !== undefined) p.currency_code = payload.currency_code;
    if (payload.currency_symbol !== undefined)
      p.currency_symbol = payload.currency_symbol;
    if (payload.monthly_income_expected !== undefined) {
      p.monthly_income_expected = payload.monthly_income_expected
        ? fromCents(toCents(payload.monthly_income_expected))
        : null;
    }
    if (payload.salary_day !== undefined) p.salary_day = payload.salary_day;
    if (payload.next_payday !== undefined) p.next_payday = payload.next_payday;
    if (payload.starting_balance !== undefined) {
      const cleanCents = toCents(payload.starting_balance);
      const cleanBal = fromCents(cleanCents);
      if (p.demo_mode_enabled) {
        vault.demo_starting_balance = cleanBal;
        syncDefaultWalletFromStartingBalance(vault, true, cleanCents);
      } else {
        p.starting_balance = cleanBal;
        syncDefaultWalletFromStartingBalance(vault, false, cleanCents);
      }
    }
    if (payload.monthly_savings_target !== undefined) {
      p.monthly_savings_target = payload.monthly_savings_target
        ? fromCents(toCents(payload.monthly_savings_target))
        : null;
    }
    if (payload.theme !== undefined) p.theme = payload.theme;
    saveVault(vault);
    return activeProfileView(vault);
  },

  completeOnboarding(payload: {
    full_name?: string;
    currency_code?: string;
    currency_symbol?: string;
    monthly_income_expected?: number | null;
    salary_day?: number | null;
    next_payday?: string | null;
    starting_balance?: number;
    monthly_savings_target?: number | null;
    commitments?: { title: string; amount: number; due_day: number }[];
    categories?: string[];
  }): Profile {
    const vault = loadVault();
    const p = vault.profile;
    p.demo_mode_enabled = false;
    if (payload.full_name !== undefined) p.full_name = payload.full_name.trim();
    if (payload.currency_code) p.currency_code = payload.currency_code;
    if (payload.currency_symbol) p.currency_symbol = payload.currency_symbol;
    const startCents = toCents(payload.starting_balance ?? 0);
    p.starting_balance = fromCents(startCents);
    syncDefaultWalletFromStartingBalance(vault, false, startCents);
    p.monthly_income_expected =
      payload.monthly_income_expected !== null &&
      payload.monthly_income_expected !== undefined
        ? fromCents(toCents(payload.monthly_income_expected))
        : null;
    p.salary_day = payload.salary_day ?? null;
    p.next_payday = payload.next_payday ?? null;
    p.monthly_savings_target =
      payload.monthly_savings_target !== null &&
      payload.monthly_savings_target !== undefined
        ? fromCents(toCents(payload.monthly_savings_target))
        : null;
    p.onboarding_completed = true;

    const today = todayIsoDate();
    if (payload.categories) {
      for (const rawName of payload.categories) {
        const clean = rawName.trim();
        if (!clean) continue;
        if (
          !vault.categories.some(
            (c) => c.name.toLowerCase() === clean.toLowerCase(),
          )
        ) {
          vault.categories.push({
            id: uid(),
            name: clean,
            kind: "expense",
            color: "#64748B",
            icon: "tag",
            is_default: false,
          });
        }
      }
    }

    if (payload.commitments) {
      for (const c of payload.commitments) {
        if (!c.title.trim() || c.amount <= 0) continue;
        vault.commitments.push({
          id: uid(),
          title: c.title.trim(),
          amount: fromCents(toCents(c.amount)),
          currency_code: p.currency_code,
          category_name: "Bills",
          due_day: c.due_day,
          next_due_date: nextOccurrenceForDay(c.due_day, today),
          frequency: "monthly",
          status: "upcoming",
          last_paid_date: null,
          last_transaction_id: null,
          reserve_in_safe_spend: true,
          notes: null,
          is_demo: false,
        });
      }
    }

    saveVault(vault);
    return activeProfileView(vault);
  },

  toggleDemoMode(enabled: boolean): Profile {
    const vault = loadVault();
    if (enabled) {
      seedDemoRecords(vault);
    }
    vault.profile.demo_mode_enabled = enabled;
    saveVault(vault);
    return activeProfileView(vault);
  },

  resetDemoData(): Profile {
    const vault = loadVault();
    clearDemoRecords(vault);
    seedDemoRecords(vault);
    vault.profile.demo_mode_enabled = true;
    saveVault(vault);
    return activeProfileView(vault);
  },

  listCategories(): Category[] {
    const vault = loadVault();
    return [...vault.categories];
  },

  createCategory(payload: {
    name: string;
    kind: "expense" | "income" | "both";
  }): Category {
    const vault = loadVault();
    const clean = payload.name.trim();
    if (!clean) throw new Error("Category name cannot be empty.");
    if (
      vault.categories.some((c) => c.name.toLowerCase() === clean.toLowerCase())
    ) {
      throw new Error(`Category '${clean}' already exists.`);
    }
    const created: Category = {
      id: uid(),
      name: clean,
      kind: payload.kind,
      color: "#FAFAFA",
      icon: "tag",
      is_default: false,
    };
    vault.categories.push(created);
    saveVault(vault);
    return { ...created };
  },

  listTransactions(params?: {
    search?: string;
    type?: string;
    category_name?: string;
    month?: string;
    start_date?: string;
    end_date?: string;
  }): Transaction[] {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    let items = vault.transactions.filter((t) => t.is_demo === isDemo);

    if (params?.type && params.type !== "all") {
      items = items.filter((t) => t.type === params.type);
    }
    if (params?.category_name && params.category_name !== "all") {
      const target = params.category_name.toLowerCase();
      items = items.filter((t) => t.category_name.toLowerCase() === target);
    }
    if (params?.month) {
      const pm = params.month.slice(0, 7);
      items = items.filter((t) => t.occurred_on.slice(0, 7) === pm);
    }
    if (params?.start_date) {
      items = items.filter((t) => t.occurred_on >= params.start_date!);
    }
    if (params?.end_date) {
      items = items.filter((t) => t.occurred_on <= params.end_date!);
    }
    if (params?.search) {
      const q = params.search.trim().toLowerCase();
      if (q) {
        items = items.filter(
          (t) =>
            t.category_name.toLowerCase().includes(q) ||
            (t.merchant || "").toLowerCase().includes(q) ||
            (t.notes || "").toLowerCase().includes(q) ||
            t.amount.includes(q),
        );
      }
    }

    return [...items].sort((a, b) => {
      if (b.occurred_on !== a.occurred_on) {
        return b.occurred_on.localeCompare(a.occurred_on);
      }
      return b.created_at.localeCompare(a.created_at);
    });
  },

  createTransaction(payload: {
    type: "income" | "expense" | "deduction";
    amount: number;
    category_name: string;
    occurred_on: string;
    wallet_id?: string | null;
    merchant?: string;
    notes?: string;
    source?: string;
  }): Transaction {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const p = activeProfileView(vault);
    const cat = resolveCategory(vault, payload.category_name);
    const wallet = resolveWalletForMode(vault, isDemo, payload.wallet_id);

    const tx: Transaction = {
      id: uid(),
      type: payload.type,
      amount: fromCents(Math.max(0, toCents(payload.amount))),
      currency_code: p.currency_code,
      category_id: cat.category_id,
      category_name: cat.category_name,
      wallet_id: wallet.id,
      wallet_name: wallet.name,
      occurred_on: (payload.occurred_on || todayIsoDate()).slice(0, 10),
      merchant: payload.merchant?.trim() || null,
      notes: payload.notes?.trim() || null,
      source: payload.source || "manual",
      is_demo: isDemo,
      created_at: new Date().toISOString(),
    };
    vault.transactions.push(tx);
    if (!isDemo) vault.profile.onboarding_completed = true;
    saveVault(vault);
    return { ...tx };
  },

  updateTransaction(
    id: string,
    payload: Partial<{
      type: "income" | "expense" | "deduction";
      amount: number;
      category_name: string;
      occurred_on: string;
      wallet_id: string | null;
      merchant: string;
      notes: string;
    }>,
  ): Transaction {
    const vault = loadVault();
    const tx = vault.transactions.find((t) => t.id === id);
    if (!tx) throw new Error("Transaction not found.");
    if (payload.type) tx.type = payload.type;
    if (payload.amount !== undefined)
      tx.amount = fromCents(Math.max(0, toCents(payload.amount)));
    if (payload.category_name !== undefined) {
      const cat = resolveCategory(vault, payload.category_name);
      tx.category_name = cat.category_name;
      tx.category_id = cat.category_id;
    }
    if (payload.wallet_id !== undefined) {
      const w = resolveWalletForMode(vault, tx.is_demo, payload.wallet_id);
      tx.wallet_id = w.id;
      tx.wallet_name = w.name;
    }
    if (payload.occurred_on !== undefined)
      tx.occurred_on = payload.occurred_on.slice(0, 10);
    if (payload.merchant !== undefined)
      tx.merchant = payload.merchant.trim() || null;
    if (payload.notes !== undefined) tx.notes = payload.notes.trim() || null;
    saveVault(vault);
    return { ...tx };
  },

  deleteTransaction(id: string): void {
    const vault = loadVault();
    // Roll back any linked external_transfer savings contributions
    const linkedContribs = vault.savings_contributions.filter(
      (sc) => sc.transaction_id === id,
    );
    for (const sc of linkedContribs) {
      const goal = vault.savings_goals.find((g) => g.id === sc.goal_id);
      if (goal) {
        const nextAmt = Math.max(0, toCents(goal.current_amount) - toCents(sc.amount));
        goal.current_amount = fromCents(nextAmt);
        goal.progress_pct = computeGoalProgressPct(
          goal.current_amount,
          goal.target_amount,
        );
        if (nextAmt < toCents(goal.target_amount) && goal.status === "completed") {
          goal.status = "active";
        }
      }
    }
    vault.savings_contributions = vault.savings_contributions.filter(
      (sc) => sc.transaction_id !== id,
    );
    vault.income_records = vault.income_records.map((ir) =>
      ir.transaction_id === id ? { ...ir, transaction_id: null } : ir,
    );
    vault.commitments = vault.commitments.map((c) =>
      c.last_transaction_id === id ? { ...c, last_transaction_id: null } : c,
    );
    if (Array.isArray(vault.peer_debts)) {
      for (const d of vault.peer_debts) {
        if (Array.isArray(d.settlements)) {
          d.settlements = d.settlements.map((s) =>
            s.transaction_id === id ? { ...s, transaction_id: null } : s,
          );
        }
      }
    }
    vault.transactions = vault.transactions.filter((t) => t.id !== id);
    saveVault(vault);
  },

  listIncome(): IncomeRecord[] {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    return vault.income_records
      .filter((r) => r.is_demo === isDemo)
      .sort((a, b) => b.received_date.localeCompare(a.received_date));
  },

  createIncome(payload: {
    source_name: string;
    amount: number;
    expected_amount?: number;
    received_date: string;
    is_recurring_salary: boolean;
    record_transaction: boolean;
    notes?: string;
  }): IncomeRecord {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const p = activeProfileView(vault);
    let txId: string | null = null;
    if (payload.record_transaction) {
      const tx = this.createTransaction({
        type: "income",
        amount: payload.amount,
        category_name: payload.is_recurring_salary ? "Salary" : "Other Income",
        occurred_on: payload.received_date,
        merchant: payload.source_name.trim(),
        notes: payload.notes,
        source: "income_module",
      });
      txId = tx.id;
    }
    const rec: IncomeRecord = {
      id: uid(),
      source_name: payload.source_name.trim() || "Income",
      expected_amount:
        payload.expected_amount !== undefined
          ? fromCents(toCents(payload.expected_amount))
          : null,
      amount: fromCents(Math.max(0, toCents(payload.amount))),
      currency_code: p.currency_code,
      received_date: payload.received_date.slice(0, 10),
      status: "received",
      is_recurring_salary: payload.is_recurring_salary,
      transaction_id: txId,
      notes: payload.notes?.trim() || null,
      is_demo: isDemo,
    };
    vault.income_records.push(rec);
    saveVault(vault);
    return { ...rec };
  },

  listCommitments(): Commitment[] {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    return vault.commitments
      .filter((c) => c.is_demo === isDemo)
      .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date));
  },

  createCommitment(payload: {
    title: string;
    amount: number;
    category_name: string;
    due_day: number;
    next_due_date: string;
    frequency: string;
    reserve_in_safe_spend: boolean;
    notes?: string;
  }): Commitment {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const p = activeProfileView(vault);
    const created: Commitment = {
      id: uid(),
      title: payload.title.trim(),
      amount: fromCents(Math.max(0, toCents(payload.amount))),
      currency_code: p.currency_code,
      category_name: payload.category_name.trim() || "Bills",
      due_day: payload.due_day,
      next_due_date: payload.next_due_date.slice(0, 10),
      frequency: (payload.frequency as Commitment["frequency"]) || "monthly",
      status: "upcoming",
      last_paid_date: null,
      last_transaction_id: null,
      reserve_in_safe_spend: payload.reserve_in_safe_spend,
      notes: payload.notes?.trim() || null,
      is_demo: isDemo,
    };
    vault.commitments.push(created);
    saveVault(vault);
    return { ...created };
  },

  payCommitment(id: string, recordExpenseTransaction = true): Commitment {
    const vault = loadVault();
    const c = vault.commitments.find((x) => x.id === id);
    if (!c) throw new Error("Commitment not found.");
    const today = todayIsoDate();
    let txId: string | null = c.last_transaction_id;
    if (recordExpenseTransaction) {
      const tx = this.createTransaction({
        type: "expense",
        amount: Number.parseFloat(c.amount),
        category_name: c.category_name,
        occurred_on: today,
        merchant: c.title,
        notes: `Commitment payment (${c.frequency})`,
        source: "commitment",
      });
      txId = tx.id;
    }
    c.last_paid_date = today;
    c.last_transaction_id = txId;
    if (c.frequency === "one_time") {
      c.status = "paid";
    } else {
      c.next_due_date = advanceCommitmentDueDate(
        c.next_due_date,
        c.due_day,
        c.frequency,
      );
      c.status = "upcoming";
    }
    saveVault(vault);
    return { ...c };
  },

  deleteCommitment(id: string): void {
    const vault = loadVault();
    vault.commitments = vault.commitments.filter((c) => c.id !== id);
    saveVault(vault);
  },

  listBudgets(month?: string): Budget[] {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    let items = vault.budgets.filter((b) => b.is_demo === isDemo);
    if (month) {
      const pm = month.slice(0, 7);
      items = items.filter((b) => b.period_month.slice(0, 7) === pm);
    }
    return [...items];
  },

  createBudget(payload: {
    category_name: string;
    period_month: string;
    limit_amount: number;
    alert_threshold_pct?: number;
    notes?: string;
  }): Budget {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const p = activeProfileView(vault);
    const pm = `${payload.period_month.slice(0, 7)}-01`;
    const cleanCat = payload.category_name.trim();
    const existing = vault.budgets.find(
      (b) =>
        b.is_demo === isDemo &&
        b.period_month.slice(0, 7) === pm.slice(0, 7) &&
        b.category_name.toLowerCase() === cleanCat.toLowerCase(),
    );
    if (existing) {
      existing.limit_amount = fromCents(Math.max(0, toCents(payload.limit_amount)));
      if (payload.alert_threshold_pct !== undefined) {
        existing.alert_threshold_pct = payload.alert_threshold_pct.toFixed(2);
      }
      if (payload.notes !== undefined) existing.notes = payload.notes || null;
      saveVault(vault);
      return { ...existing };
    }
    const created: Budget = {
      id: uid(),
      category_name: cleanCat,
      period_month: pm,
      limit_amount: fromCents(Math.max(0, toCents(payload.limit_amount))),
      currency_code: p.currency_code,
      alert_threshold_pct: (payload.alert_threshold_pct ?? 80).toFixed(2),
      notes: payload.notes?.trim() || null,
      is_demo: isDemo,
    };
    vault.budgets.push(created);
    saveVault(vault);
    return { ...created };
  },

  deleteBudget(id: string): void {
    const vault = loadVault();
    vault.budgets = vault.budgets.filter((b) => b.id !== id);
    saveVault(vault);
  },

  getBudgetStatuses(month?: string): BudgetStatusItem[] {
    return buildActiveSnapshot(loadVault(), month).snapshot.budget_statuses;
  },

  getBudgetRecommendations(month?: string): SmartFinancialPlan {
    const vault = loadVault();
    const { profile, txs, commitments, budgets, snapshot } = buildActiveSnapshot(
      vault,
      month,
    );
    return generateSpendingAndInvestmentPlan({
      profile,
      snapshot,
      transactions: txs,
      commitments,
      budgets,
    });
  },

  applyBudgetRecommendations(
    periodMonth: string,
    categories?: string[],
  ): Budget[] {
    const plan = this.getBudgetRecommendations(periodMonth);
    const allow = categories
      ? new Set(categories.map((c) => c.toLowerCase()))
      : null;
    const applied: Budget[] = [];
    for (const rec of plan.category_recommendations) {
      if (allow && !allow.has(rec.category_name.toLowerCase())) continue;
      const b = this.createBudget({
        category_name: rec.category_name,
        period_month: plan.period_month,
        limit_amount: Number.parseFloat(rec.recommended_limit),
        alert_threshold_pct: 80,
        notes: "AI Spend & Invest recommended cap",
      });
      applied.push(b);
    }
    return applied;
  },

  getSavings(): {
    goals: SavingsGoal[];
    contributions: SavingsContribution[];
  } {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const goals = vault.savings_goals
      .filter((g) => g.is_demo === isDemo)
      .map((g) => ({
        ...g,
        progress_pct: computeGoalProgressPct(g.current_amount, g.target_amount),
      }));
    const contributions = vault.savings_contributions
      .filter((c) => c.is_demo === isDemo)
      .sort((a, b) => b.contributed_on.localeCompare(a.contributed_on));
    return { goals, contributions };
  },

  createSavingsGoal(payload: {
    name: string;
    target_amount: number;
    current_amount?: number;
    target_date?: string | null;
    monthly_contribution_target?: number | null;
    is_protected?: boolean;
    notes?: string;
  }): SavingsGoal {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const p = activeProfileView(vault);
    const curStr = fromCents(Math.max(0, toCents(payload.current_amount ?? 0)));
    const tgtStr = fromCents(Math.max(0, toCents(payload.target_amount)));
    const goal: SavingsGoal = {
      id: uid(),
      name: payload.name.trim(),
      target_amount: tgtStr,
      current_amount: curStr,
      currency_code: p.currency_code,
      target_date: payload.target_date ?? null,
      monthly_contribution_target:
        payload.monthly_contribution_target !== null &&
        payload.monthly_contribution_target !== undefined
          ? fromCents(toCents(payload.monthly_contribution_target))
          : null,
      is_protected: payload.is_protected ?? true,
      status: toCents(curStr) >= toCents(tgtStr) && toCents(tgtStr) > 0 ? "completed" : "active",
      progress_pct: computeGoalProgressPct(curStr, tgtStr),
      notes: payload.notes?.trim() || null,
      is_demo: isDemo,
    };
    vault.savings_goals.push({ ...goal });
    if (toCents(curStr) > 0) {
      vault.savings_contributions.push({
        id: uid(),
        goal_id: goal.id,
        amount: curStr,
        contributed_on: todayIsoDate(),
        allocation_type: "reserve",
        transaction_id: null,
        notes: "Initial goal balance",
        is_demo: isDemo,
      });
    }
    saveVault(vault);
    return goal;
  },

  deleteSavingsGoal(id: string): void {
    const vault = loadVault();
    vault.savings_goals = vault.savings_goals.filter((g) => g.id !== id);
    vault.savings_contributions = vault.savings_contributions.filter(
      (c) => c.goal_id !== id,
    );
    saveVault(vault);
  },

  createSavingsContribution(payload: {
    goal_id: string;
    amount: number;
    contributed_on: string;
    allocation_type: "reserve" | "external_transfer";
    notes?: string;
  }): SavingsContribution {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const goal = vault.savings_goals.find((g) => g.id === payload.goal_id);
    if (!goal) throw new Error("Savings goal not found.");

    const amtCents = Math.max(0, toCents(payload.amount));
    let linkedTxId: string | null = null;
    if (payload.allocation_type === "external_transfer") {
      const tx = this.createTransaction({
        type: "deduction",
        amount: payload.amount,
        category_name: "Other",
        occurred_on: payload.contributed_on,
        merchant: `Transfer to ${goal.name}`,
        notes: payload.notes || "External savings/SIP transfer",
        source: "savings_transfer",
      });
      linkedTxId = tx.id;
    }

    const nextCur = toCents(goal.current_amount) + amtCents;
    goal.current_amount = fromCents(nextCur);
    goal.progress_pct = computeGoalProgressPct(
      goal.current_amount,
      goal.target_amount,
    );
    if (nextCur >= toCents(goal.target_amount) && toCents(goal.target_amount) > 0) {
      goal.status = "completed";
    }

    const contrib: SavingsContribution = {
      id: uid(),
      goal_id: goal.id,
      amount: fromCents(amtCents),
      contributed_on: payload.contributed_on.slice(0, 10),
      allocation_type: payload.allocation_type,
      transaction_id: linkedTxId,
      notes: payload.notes?.trim() || null,
      is_demo: isDemo,
    };
    vault.savings_contributions.push(contrib);
    saveVault(vault);
    return { ...contrib };
  },

  listPeerDebts(): PeerDebt[] {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    if (isDemo) seedDemoPeerDebts(vault);
    return sortPeerDebts(
      (vault.peer_debts || []).filter((d) => d.is_demo === isDemo),
    );
  },

  createPeerDebt(payload: {
    person_name: string;
    direction: "lent" | "borrowed";
    amount: number;
    created_on?: string;
    due_date?: string | null;
    reason?: string;
    affect_cash_balance?: boolean;
    split_group_id?: string | null;
  }): PeerDebt {
    const vault = loadVault();
    if (!Array.isArray(vault.peer_debts)) vault.peer_debts = [];
    const isDemo = vault.profile.demo_mode_enabled;
    const p = activeProfileView(vault);
    const person = payload.person_name.trim();
    if (!person) throw new Error("Person name is required.");
    const amtCents = Math.max(0, toCents(payload.amount));
    if (amtCents <= 0) throw new Error("Amount must be greater than zero.");
    const amtStr = fromCents(amtCents);
    const direction = payload.direction === "borrowed" ? "borrowed" : "lent";
    const affectCash =
      payload.affect_cash_balance !== undefined
        ? payload.affect_cash_balance
        : direction === "lent";
    const created: PeerDebt = {
      id: uid(),
      person_name: person,
      direction,
      principal_amount: amtStr,
      settled_amount: "0.00",
      remaining_amount: amtStr,
      currency_code: p.currency_code,
      created_on: (payload.created_on || todayIsoDate()).slice(0, 10),
      due_date: payload.due_date ? payload.due_date.slice(0, 10) : null,
      reason: payload.reason?.trim() || null,
      status: "pending",
      settled_on: null,
      affect_cash_balance: affectCash,
      split_group_id: payload.split_group_id || null,
      settlements: [],
      is_demo: isDemo,
      created_at: new Date().toISOString(),
    };
    vault.peer_debts.push(created);
    if (!isDemo) vault.profile.onboarding_completed = true;
    saveVault(vault);
    return { ...created, settlements: [] };
  },

  createSplitBill(payload: {
    title: string;
    total_amount: number;
    category_name: string;
    occurred_on?: string;
    friends: string[];
    include_self?: boolean;
    due_date?: string | null;
  }): {
    transaction: Transaction | null;
    peer_debts: PeerDebt[];
    per_person_amount: string;
  } {
    const vault = loadVault();
    if (!Array.isArray(vault.peer_debts)) vault.peer_debts = [];
    const isDemo = vault.profile.demo_mode_enabled;
    const p = activeProfileView(vault);
    const cleanTitle = payload.title.trim() || "Group Split";
    const cleanFriends = payload.friends
      .map((f) => f.trim())
      .filter((f) => f.length > 0);
    if (cleanFriends.length === 0) {
      throw new Error("Add at least one friend to split the bill with.");
    }
    const totalCents = Math.max(0, toCents(payload.total_amount));
    if (totalCents <= 0) {
      throw new Error("Total bill amount must be greater than zero.");
    }
    const includeSelf = payload.include_self ?? true;
    const participantCount = cleanFriends.length + (includeSelf ? 1 : 0);
    const baseShare = Math.floor(totalCents / participantCount);
    const remainder = totalCents - baseShare * participantCount;
    const occDate = (payload.occurred_on || todayIsoDate()).slice(0, 10);
    const dueDate = payload.due_date ? payload.due_date.slice(0, 10) : null;
    const groupId = uid();
    const nowIso = new Date().toISOString();

    let selfTx: Transaction | null = null;
    if (includeSelf) {
      const selfCents = baseShare + remainder;
      if (selfCents > 0) {
        const cat = resolveCategory(vault, payload.category_name || "Food");
        const tx: Transaction = {
          id: uid(),
          type: "expense",
          amount: fromCents(selfCents),
          currency_code: p.currency_code,
          category_id: cat.category_id,
          category_name: cat.category_name,
          occurred_on: occDate,
          merchant: cleanTitle,
          notes: `My 1/${participantCount} share (split with ${cleanFriends.join(", ")})`,
          source: "split_bill",
          is_demo: isDemo,
          created_at: nowIso,
        };
        vault.transactions.push(tx);
        selfTx = { ...tx };
      }
    }

    const createdDebts: PeerDebt[] = [];
    cleanFriends.forEach((friendName, idx) => {
      const friendCents = baseShare + (!includeSelf && idx < remainder ? 1 : 0);
      if (friendCents <= 0) return;
      const amtStr = fromCents(friendCents);
      const debt: PeerDebt = {
        id: uid(),
        person_name: friendName,
        direction: "lent",
        principal_amount: amtStr,
        settled_amount: "0.00",
        remaining_amount: amtStr,
        currency_code: p.currency_code,
        created_on: occDate,
        due_date: dueDate,
        reason: `${cleanTitle} (1/${participantCount} split)`,
        status: "pending",
        settled_on: null,
        affect_cash_balance: true,
        split_group_id: groupId,
        settlements: [],
        is_demo: isDemo,
        created_at: nowIso,
      };
      vault.peer_debts.push(debt);
      createdDebts.push({ ...debt, settlements: [] });
    });

    if (!isDemo) vault.profile.onboarding_completed = true;
    saveVault(vault);
    return {
      transaction: selfTx,
      peer_debts: createdDebts,
      per_person_amount: fromCents(baseShare),
    };
  },

  settlePeerDebt(
    id: string,
    payload?: {
      amount?: number;
      settled_on?: string;
      note?: string;
      record_expense_category?: string | null;
    },
  ): PeerDebt {
    const vault = loadVault();
    if (!Array.isArray(vault.peer_debts)) vault.peer_debts = [];
    const debt = vault.peer_debts.find((d) => d.id === id);
    if (!debt) throw new Error("Lend / borrow entry not found.");
    const remainingCents = Math.max(0, toCents(debt.remaining_amount));
    if (debt.status === "settled" || remainingCents <= 0) {
      return { ...debt, settlements: [...(debt.settlements || [])] };
    }
    const payCents =
      payload?.amount !== undefined
        ? Math.min(remainingCents, Math.max(1, toCents(payload.amount)))
        : remainingCents;
    const settledDate = (payload?.settled_on || todayIsoDate()).slice(0, 10);

    let linkedTxId: string | null = null;
    if (payload?.record_expense_category && debt.direction === "borrowed") {
      const p = activeProfileView(vault);
      const cat = resolveCategory(vault, payload.record_expense_category);
      const tx: Transaction = {
        id: uid(),
        type: "expense",
        amount: fromCents(payCents),
        currency_code: p.currency_code,
        category_id: cat.category_id,
        category_name: cat.category_name,
        occurred_on: settledDate,
        merchant: debt.person_name,
        notes: debt.reason
          ? `Paid back ${debt.person_name}: ${debt.reason}`
          : `Paid back ${debt.person_name}`,
        source: "peer_settlement",
        is_demo: debt.is_demo,
        created_at: new Date().toISOString(),
      };
      vault.transactions.push(tx);
      linkedTxId = tx.id;
    }

    if (!Array.isArray(debt.settlements)) debt.settlements = [];
    const settlement: PeerDebtSettlement = {
      id: uid(),
      amount: fromCents(payCents),
      settled_on: settledDate,
      note: payload?.note?.trim() || null,
      transaction_id: linkedTxId,
    };
    debt.settlements.push(settlement);

    const nextSettled = Math.max(0, toCents(debt.settled_amount)) + payCents;
    const nextRemaining = Math.max(0, remainingCents - payCents);
    debt.settled_amount = fromCents(nextSettled);
    debt.remaining_amount = fromCents(nextRemaining);
    if (nextRemaining === 0) {
      debt.status = "settled";
      debt.settled_on = settledDate;
    }

    saveVault(vault);
    return {
      ...debt,
      settlements: debt.settlements.map((s) => ({ ...s })),
    };
  },

  deletePeerDebt(id: string): void {
    const vault = loadVault();
    if (!Array.isArray(vault.peer_debts)) return;
    vault.peer_debts = vault.peer_debts.filter((d) => d.id !== id);
    saveVault(vault);
  },

  listWallets(): WalletAccount[] {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    return ensureModeWallets(vault, isDemo).map((w) => ({ ...w }));
  },

  getWalletsOverview(month?: string): {
    summaries: WalletSummaryItem[];
    transfers: WalletTransfer[];
    liquid_cash_balance: string;
    credit_card_due_total: string;
    net_available_balance: string;
  } {
    const vault = loadVault();
    const built = buildActiveSnapshot(vault, month);
    const transfers = [...built.walletTransfers]
      .sort((a, b) => {
        if (b.transferred_on !== a.transferred_on) {
          return b.transferred_on.localeCompare(a.transferred_on);
        }
        return b.created_at.localeCompare(a.created_at);
      })
      .map((t) => ({ ...t }));
    return {
      summaries: built.walletSummaries,
      transfers,
      liquid_cash_balance:
        built.snapshot.liquid_cash_balance || built.snapshot.available_balance,
      credit_card_due_total: built.snapshot.credit_card_due_total || "0.00",
      net_available_balance: built.snapshot.available_balance,
    };
  },

  createWallet(payload: {
    name: string;
    kind: WalletKind;
    opening_balance?: number;
    credit_limit?: number | null;
    due_day?: number | null;
    is_default?: boolean;
  }): WalletAccount {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const modeWallets = ensureModeWallets(vault, isDemo);
    const cleanName = payload.name.trim();
    if (!cleanName) throw new Error("Account / wallet name is required.");
    if (
      modeWallets.some((w) => w.name.toLowerCase() === cleanName.toLowerCase())
    ) {
      throw new Error(`Account "${cleanName}" already exists.`);
    }
    const makeDefault = Boolean(payload.is_default && payload.kind !== "credit_card");
    if (makeDefault) {
      for (const w of modeWallets) w.is_default = false;
    }
    const created: WalletAccount = {
      id: uid(),
      name: cleanName,
      kind: payload.kind,
      opening_balance: fromCents(toCents(payload.opening_balance ?? 0)),
      credit_limit:
        payload.kind === "credit_card" &&
        payload.credit_limit !== null &&
        payload.credit_limit !== undefined
          ? fromCents(Math.max(0, toCents(payload.credit_limit)))
          : null,
      due_day:
        payload.kind === "credit_card" && payload.due_day
          ? Math.min(31, Math.max(1, Math.round(payload.due_day)))
          : null,
      is_default: makeDefault,
      is_demo: isDemo,
      created_at: new Date().toISOString(),
    };
    vault.wallets.push(created);
    syncStartingBalanceFromWallets(vault, isDemo);
    if (!isDemo) vault.profile.onboarding_completed = true;
    saveVault(vault);
    return { ...created };
  },

  updateWallet(
    id: string,
    payload: Partial<{
      name: string;
      opening_balance: number;
      credit_limit: number | null;
      due_day: number | null;
      is_default: boolean;
    }>,
  ): WalletAccount {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const modeWallets = ensureModeWallets(vault, isDemo);
    const w = modeWallets.find((x) => x.id === id);
    if (!w) throw new Error("Wallet account not found.");
    if (payload.name !== undefined && payload.name.trim()) {
      w.name = payload.name.trim();
      for (const tx of vault.transactions) {
        if (tx.wallet_id === w.id) tx.wallet_name = w.name;
      }
    }
    if (payload.opening_balance !== undefined) {
      w.opening_balance = fromCents(toCents(payload.opening_balance));
    }
    if (w.kind === "credit_card") {
      if (payload.credit_limit !== undefined) {
        w.credit_limit =
          payload.credit_limit !== null && payload.credit_limit > 0
            ? fromCents(toCents(payload.credit_limit))
            : null;
      }
      if (payload.due_day !== undefined) {
        w.due_day = payload.due_day
          ? Math.min(31, Math.max(1, Math.round(payload.due_day)))
          : null;
      }
    }
    if (payload.is_default && w.kind !== "credit_card") {
      for (const other of modeWallets) other.is_default = other.id === w.id;
    }
    syncStartingBalanceFromWallets(vault, isDemo);
    saveVault(vault);
    return { ...w };
  },

  deleteWallet(id: string): void {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const modeWallets = ensureModeWallets(vault, isDemo);
    const target = modeWallets.find((w) => w.id === id);
    if (!target) return;
    const remainingNonCredit = modeWallets.filter(
      (w) => w.id !== id && w.kind !== "credit_card",
    );
    if (remainingNonCredit.length === 0) {
      throw new Error("Keep at least one Bank or Cash account.");
    }
    vault.wallets = vault.wallets.filter((w) => w.id !== id);
    const fallback =
      remainingNonCredit.find((w) => w.is_default) || remainingNonCredit[0];
    fallback.is_default = true;
    for (const tx of vault.transactions) {
      if (tx.wallet_id === id) {
        tx.wallet_id = fallback.id;
        tx.wallet_name = fallback.name;
      }
    }
    vault.wallet_transfers = (vault.wallet_transfers || []).filter(
      (tr) => tr.from_wallet_id !== id && tr.to_wallet_id !== id,
    );
    syncStartingBalanceFromWallets(vault, isDemo);
    saveVault(vault);
  },

  createWalletTransfer(payload: {
    from_wallet_id: string;
    to_wallet_id: string;
    amount: number;
    transferred_on?: string;
    note?: string;
  }): WalletTransfer {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const modeWallets = ensureModeWallets(vault, isDemo);
    const fromW = modeWallets.find((w) => w.id === payload.from_wallet_id);
    const toW = modeWallets.find((w) => w.id === payload.to_wallet_id);
    if (!fromW || !toW) throw new Error("Select valid source and destination accounts.");
    if (fromW.id === toW.id) {
      throw new Error("Source and destination accounts must be different.");
    }
    const amtCents = Math.max(0, toCents(payload.amount));
    if (amtCents <= 0) throw new Error("Transfer amount must be greater than zero.");

    const transfer: WalletTransfer = {
      id: uid(),
      from_wallet_id: fromW.id,
      to_wallet_id: toW.id,
      amount: fromCents(amtCents),
      transferred_on: (payload.transferred_on || todayIsoDate()).slice(0, 10),
      note: payload.note?.trim() || null,
      is_demo: isDemo,
      created_at: new Date().toISOString(),
    };
    vault.wallet_transfers.push(transfer);
    if (!isDemo) vault.profile.onboarding_completed = true;
    saveVault(vault);
    return { ...transfer };
  },

  deleteWalletTransfer(id: string): void {
    const vault = loadVault();
    if (!Array.isArray(vault.wallet_transfers)) return;
    vault.wallet_transfers = vault.wallet_transfers.filter((t) => t.id !== id);
    saveVault(vault);
  },

  getDashboard(month?: string, aiConfigured = false): DashboardData {
    return buildDashboard(loadVault(), month, aiConfigured).dash;
  },

  /**
   * Lightweight chat context: computes the dashboard snapshot ONCE and exposes
   * active transactions, categories, and a memoized lazy `getPlan()` thunk so
   * quick offline commands skip multi-month plan generation completely.
   */
  getChatContext(
    month?: string,
    aiConfigured = false,
  ): {
    dash: DashboardData;
    txs: Transaction[];
    peerDebts: PeerDebt[];
    walletSummaries: WalletSummaryItem[];
    categories: Category[];
    getPlan: () => SmartFinancialPlan;
  } {
    const vault = loadVault();
    const { dash, built } = buildDashboard(vault, month, aiConfigured);
    let cachedPlan: SmartFinancialPlan | null = null;
    return {
      dash,
      txs: built.txs,
      peerDebts: built.peerDebts,
      walletSummaries: built.walletSummaries,
      categories: vault.categories,
      getPlan: () => {
        if (!cachedPlan) {
          cachedPlan = generateSpendingAndInvestmentPlan({
            profile: built.profile,
            snapshot: built.snapshot,
            transactions: built.txs,
            commitments: built.commitments,
            budgets: built.budgets,
          });
        }
        return cachedPlan;
      },
    };
  },

  /** Dashboard + spend/invest plan from a single snapshot computation. */
  getDashboardWithPlan(
    month?: string,
    aiConfigured = false,
  ): { dash: DashboardData; plan: SmartFinancialPlan } {
    const { dash, built } = buildDashboard(loadVault(), month, aiConfigured);
    const plan = generateSpendingAndInvestmentPlan({
      profile: built.profile,
      snapshot: built.snapshot,
      transactions: built.txs,
      commitments: built.commitments,
      budgets: built.budgets,
    });
    return { dash, plan };
  },

  getReports(months = 6): ReportsData {
    const vault = loadVault();
    const isDemo = vault.profile.demo_mode_enabled;
    const profile = activeProfileView(vault);
    const txs = vault.transactions.filter((x) => x.is_demo === isDemo);
    const today = todayIsoDate();
    const { year, month } = parsePeriodMonth(undefined, today);

    const monthKeys: string[] = [];
    for (let offset = -(months - 1); offset <= 0; offset += 1) {
      const totalM = year * 12 + (month - 1) + offset;
      const yr = Math.floor(totalM / 12);
      const mo = (totalM % 12) + 1;
      monthKeys.push(`${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}`);
    }
    const keySet = new Set(monthKeys);
    const incMap = new Map<string, number>();
    const expMap = new Map<string, number>();
    const catMap = new Map<string, number>();
    let totalInc = 0;
    let totalExp = 0;

    for (const tx of txs) {
      const mk = tx.occurred_on.slice(0, 7);
      if (!keySet.has(mk)) continue;
      const amt = toCents(tx.amount);
      if (tx.type === "income") {
        incMap.set(mk, (incMap.get(mk) || 0) + amt);
        totalInc += amt;
      } else {
        expMap.set(mk, (expMap.get(mk) || 0) + amt);
        totalExp += amt;
        const cname = tx.category_name.trim() || "Other";
        catMap.set(cname, (catMap.get(cname) || 0) + amt);
      }
    }

    const monthlySeries: MonthlyReportPoint[] = monthKeys.map((mk) => {
      const inc = incMap.get(mk) || 0;
      const exp = expMap.get(mk) || 0;
      const sav = inc - exp;
      const rate = inc > 0 ? Math.max(0, Math.min(100, (sav / inc) * 100)) : 0;
      return {
        month: mk,
        income: fromCents(inc),
        expenses: fromCents(exp),
        savings: fromCents(sav),
        savings_rate_pct: rate.toFixed(2),
      };
    });

    const categoryBreakdown: CategorySpendItem[] = Array.from(catMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([category_name, amt]) => ({
        category_name,
        amount: fromCents(amt),
        share_pct: totalExp > 0 ? ((amt / totalExp) * 100).toFixed(2) : "0.00",
      }));

    const totalSav = totalInc - totalExp;
    const avgRate =
      totalInc > 0 ? Math.max(0, Math.min(100, (totalSav / totalInc) * 100)) : 0;

    return {
      currency_code: profile.currency_code,
      currency_symbol: profile.currency_symbol,
      monthly_series: monthlySeries,
      category_breakdown: categoryBreakdown,
      total_income: fromCents(totalInc),
      total_expenses: fromCents(totalExp),
      total_savings: fromCents(totalSav),
      average_savings_rate_pct: avgRate.toFixed(2),
    };
  },

  exportCsvString(): string {
    const txs = this.listTransactions();
    const escapeCell = (raw: string | null | undefined): string => {
      let s = String(raw ?? "");
      if (/^[=+\-@\t\r]/.test(s)) {
        s = `'${s}`;
      }
      if (/[",\n\r]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const header = [
      "Date",
      "Type",
      "Category",
      "Amount",
      "Currency",
      "Merchant",
      "Notes",
      "Source",
    ].join(",");
    const rows = txs.map((t) =>
      [
        escapeCell(t.occurred_on),
        escapeCell(t.type),
        escapeCell(t.category_name),
        escapeCell(t.amount),
        escapeCell(t.currency_code),
        escapeCell(t.merchant),
        escapeCell(t.notes),
        escapeCell(t.source),
      ].join(","),
    );
    return [header, ...rows].join("\n");
  },

  exportFullBackupJson(): string {
    const vault = loadVault();
    return JSON.stringify(vault, null, 2);
  },

  importFullBackupJson(rawJson: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new Error("Invalid Balancio backup file: not valid JSON.");
    }
    const vault = validateBackup(parsed);
    saveVault(vault);
  },

  // AI Conversation Persistence
  listConversations(): AIConversation[] {
    const vault = loadVault();
    return [...vault.ai_conversations].sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at),
    );
  },

  listMessages(conversationId: string): AIMessage[] {
    const vault = loadVault();
    return vault.ai_messages
      .filter((m) => m.conversation_id === conversationId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  },

  ensureConversation(conversationId?: string, firstPrompt?: string): AIConversation {
    const vault = loadVault();
    if (conversationId) {
      const found = vault.ai_conversations.find((c) => c.id === conversationId);
      if (found) return { ...found };
    }
    const created: AIConversation = {
      id: uid(),
      title: (firstPrompt || "Financial Chat").slice(0, 48),
      updated_at: new Date().toISOString(),
    };
    vault.ai_conversations.push(created);
    saveVault(vault);
    return { ...created };
  },

  appendMessage(msg: Omit<AIMessage, "id" | "created_at">): AIMessage {
    const vault = loadVault();
    const created: AIMessage = {
      ...msg,
      id: uid(),
      created_at: new Date().toISOString(),
    };
    vault.ai_messages.push(created);
    const conv = vault.ai_conversations.find((c) => c.id === msg.conversation_id);
    if (conv) conv.updated_at = created.created_at;
    saveVault(vault);
    return { ...created };
  },

  resolvePendingMessage(
    messageId: string,
    decision: "confirm" | "reject",
  ): { message: AIMessage; data_mutated: boolean } {
    const vault = loadVault();
    const msg = vault.ai_messages.find((m) => m.id === messageId);
    if (!msg || !msg.pending_action) {
      throw new Error("Pending confirmation message not found.");
    }
    if (msg.confirmation_status !== "pending") {
      return { message: { ...msg }, data_mutated: false };
    }

    if (decision === "reject") {
      msg.confirmation_status = "rejected";
      msg.content = `${msg.content}\n\n*(Cancelled — ledger unchanged.)*`;
      saveVault(vault);
      return { message: { ...msg }, data_mutated: false };
    }

    const action: PendingActionPayload = msg.pending_action;
    const data = action.data || {};
    if (action.action_type === "add_transaction") {
      this.createTransaction({
        type: (data.type as "income" | "expense" | "deduction") || "expense",
        amount: Number(data.amount || 0),
        category_name: String(data.category_name || "Other"),
        occurred_on: String(data.occurred_on || todayIsoDate()),
        wallet_id: data.wallet_id ? String(data.wallet_id) : undefined,
        merchant: data.merchant ? String(data.merchant) : undefined,
        notes: data.notes ? String(data.notes) : "Added via Balancio AI",
        source: "ai_confirmed",
      });
    } else if (action.action_type === "apply_recommended_budgets") {
      this.applyBudgetRecommendations(
        String(data.period_month || todayIsoDate().slice(0, 7)),
      );
    } else if (action.action_type === "create_savings_goal") {
      this.createSavingsGoal({
        name: String(data.name || "Savings Goal"),
        target_amount: Number(data.target_amount || 0),
        monthly_contribution_target: data.monthly_contribution_target
          ? Number(data.monthly_contribution_target)
          : null,
        is_protected: true,
      });
    } else if (action.action_type === "create_commitment") {
      const dueDay = Math.min(31, Math.max(1, Number(data.due_day || 5)));
      this.createCommitment({
        title: String(data.title || "Monthly Bill"),
        amount: Number(data.amount || 0),
        category_name: String(data.category_name || "Bills"),
        due_day: dueDay,
        next_due_date: String(
          data.next_due_date || nextOccurrenceForDay(dueDay, todayIsoDate()),
        ),
        frequency: String(data.frequency || "monthly"),
        reserve_in_safe_spend: true,
        notes: "Added via Balancio AI",
      });
    } else if (action.action_type === "set_category_budget") {
      this.createBudget({
        category_name: String(data.category_name || "Other"),
        period_month: String(data.period_month || todayIsoDate().slice(0, 7)),
        limit_amount: Number(data.limit_amount || 0),
        alert_threshold_pct: 80,
        notes: "Set via Balancio AI",
      });
    } else if (action.action_type === "create_peer_debt") {
      const dir = data.direction === "borrowed" ? "borrowed" : "lent";
      this.createPeerDebt({
        person_name: String(data.person_name || "Friend"),
        direction: dir,
        amount: Number(data.amount || 0),
        created_on: String(data.created_on || todayIsoDate()),
        due_date: data.due_date ? String(data.due_date) : null,
        reason: data.reason ? String(data.reason) : "Logged via Balancio AI",
        affect_cash_balance:
          typeof data.affect_cash_balance === "boolean"
            ? data.affect_cash_balance
            : dir === "lent",
      });
    } else if (action.action_type === "transfer_wallet") {
      this.createWalletTransfer({
        from_wallet_id: String(data.from_wallet_id || ""),
        to_wallet_id: String(data.to_wallet_id || ""),
        amount: Number(data.amount || 0),
        transferred_on: String(data.transferred_on || todayIsoDate()),
        note: data.note ? String(data.note) : "Transfer via Balancio AI",
      });
    }

    // Re-load vault because createTransaction/etc saved updates
    const updatedVault = loadVault();
    const updatedMsg = updatedVault.ai_messages.find((m) => m.id === messageId)!;
    updatedMsg.confirmation_status = "confirmed";
    updatedMsg.content = `${updatedMsg.content}\n\n*(Confirmed & saved to your phone ledger.)*`;
    saveVault(updatedVault);
    return { message: { ...updatedMsg }, data_mutated: true };
  },
};
