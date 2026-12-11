/**
 * Balancio app data API.
 *
 * Every call runs 100% on the phone: the ledger lives in the on-device vault
 * (localStorage + IndexedDB) and AI runs through the on-device engine with
 * optional Gemini keys. There is no backend server.
 */
import { todayIsoDate } from "@/lib/on-device/financial-engine";
import {
  getOnDeviceAiStatus,
  hydrateGeminiKeysFromDeviceVault,
  sendOnDeviceAiChat,
} from "@/lib/on-device/gemini-ai";
import {
  flushVault,
  hydrateVaultFromIndexedDb,
  onDeviceDb,
} from "@/lib/on-device/ledger-db";
import {
  decryptVaultPayload,
  encryptVaultPayload,
  isEncryptedVaultEnvelope,
  runQuantumCryptoSelfTest,
} from "@/lib/security/quantum-vault";

type Db = typeof onDeviceDb;
type Arg<K extends keyof Db, I extends number = 0> = Parameters<Db[K]>[I];

/** Waits for the IndexedDB-backed vault to hydrate, then runs a vault call. */
async function withVault<T>(run: () => T): Promise<T> {
  await hydrateVaultFromIndexedDb();
  return run();
}

/** Same as withVault, but also unseals stored Gemini keys first (AI calls). */
async function withVaultAndKeys<T>(run: () => T | Promise<T>): Promise<T> {
  await hydrateVaultFromIndexedDb();
  await hydrateGeminiKeysFromDeviceVault();
  return run();
}

// ---------------------------------------------------------------------------
// Backup reminders
// ---------------------------------------------------------------------------

const LAST_BACKUP_STORAGE_KEY = "balancio_last_backup_iso_v1";

export function recordBackupTimestamp(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_BACKUP_STORAGE_KEY, new Date().toISOString());
    window.dispatchEvent(new Event("balancio:backup-updated"));
  } catch {
    // ignore storage errors
  }
}

export function getBackupStatus(): {
  lastBackupIso: string | null;
  daysSinceBackup: number | null;
} {
  const empty = { lastBackupIso: null, daysSinceBackup: null };
  if (typeof window === "undefined") return empty;
  try {
    const raw = window.localStorage.getItem(LAST_BACKUP_STORAGE_KEY);
    const ts = raw ? Date.parse(raw) : Number.NaN;
    if (!raw || !Number.isFinite(ts)) return empty;
    return {
      lastBackupIso: raw,
      daysSinceBackup: Math.max(0, Math.floor((Date.now() - ts) / 86_400_000)),
    };
  } catch {
    return empty;
  }
}

// ---------------------------------------------------------------------------
// File export (Android share sheet, anchor download in the desktop simulator)
// ---------------------------------------------------------------------------

async function isNativeCapacitor(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const { Capacitor } = await import("@capacitor/core");
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

async function saveTextFile(
  content: string,
  filename: string,
  mimeType: string,
  title: string,
): Promise<void> {
  if (await isNativeCapacitor()) {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    const result = await Filesystem.writeFile({
      path: filename,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    await Share.share({ title, url: result.uri, dialogTitle: "Save or share backup" });
    return;
  }
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke later: some WebViews start the download asynchronously.
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const api = {
  // Dashboard & profile
  getDashboard: (month?: string) =>
    withVault(() => onDeviceDb.getDashboard(month, getOnDeviceAiStatus().llm_configured)),
  updateProfile: (p: Arg<"updateProfile">) => withVault(() => onDeviceDb.updateProfile(p)),
  completeOnboarding: (p: Arg<"completeOnboarding">) =>
    withVault(() => onDeviceDb.completeOnboarding(p)),
  toggleDemoMode: (enabled: boolean) => withVault(() => onDeviceDb.toggleDemoMode(enabled)),
  resetDemoData: () => withVault(() => onDeviceDb.resetDemoData()),

  // Categories & transactions
  listCategories: () => withVault(() => onDeviceDb.listCategories()),
  createCategory: (p: Arg<"createCategory">) => withVault(() => onDeviceDb.createCategory(p)),
  listTransactions: (params?: Arg<"listTransactions">) =>
    withVault(() => onDeviceDb.listTransactions(params)),
  createTransaction: (p: Arg<"createTransaction">) =>
    withVault(() => onDeviceDb.createTransaction(p)),
  updateTransaction: (id: string, p: Arg<"updateTransaction", 1>) =>
    withVault(() => onDeviceDb.updateTransaction(id, p)),
  deleteTransaction: (id: string) => withVault(() => onDeviceDb.deleteTransaction(id)),

  // Income & bills
  listIncome: () => withVault(() => onDeviceDb.listIncome()),
  createIncome: (p: Arg<"createIncome">) => withVault(() => onDeviceDb.createIncome(p)),
  listCommitments: () => withVault(() => onDeviceDb.listCommitments()),
  createCommitment: (p: Arg<"createCommitment">) =>
    withVault(() => onDeviceDb.createCommitment(p)),
  payCommitment: (id: string, recordExpense = true) =>
    withVault(() => onDeviceDb.payCommitment(id, recordExpense)),
  deleteCommitment: (id: string) => withVault(() => onDeviceDb.deleteCommitment(id)),

  // Budgets & plan
  getBudgetStatuses: (month?: string) => withVault(() => onDeviceDb.getBudgetStatuses(month)),
  getBudgetRecommendations: (month?: string) =>
    withVault(() => onDeviceDb.getBudgetRecommendations(month)),
  applyBudgetRecommendations: (periodMonth: string, categories?: string[]) =>
    withVault(() => onDeviceDb.applyBudgetRecommendations(periodMonth, categories)),
  createBudget: (p: Arg<"createBudget">) => withVault(() => onDeviceDb.createBudget(p)),
  deleteBudget: (id: string) => withVault(() => onDeviceDb.deleteBudget(id)),

  // Savings goals
  getSavings: () => withVault(() => onDeviceDb.getSavings()),
  createSavingsGoal: (p: Arg<"createSavingsGoal">) =>
    withVault(() => onDeviceDb.createSavingsGoal(p)),
  deleteSavingsGoal: (id: string) => withVault(() => onDeviceDb.deleteSavingsGoal(id)),
  createSavingsContribution: (p: Arg<"createSavingsContribution">) =>
    withVault(() => onDeviceDb.createSavingsContribution(p)),

  // Lend, borrow & split
  listPeerDebts: () => withVault(() => onDeviceDb.listPeerDebts()),
  createPeerDebt: (p: Arg<"createPeerDebt">) => withVault(() => onDeviceDb.createPeerDebt(p)),
  createSplitBill: (p: Arg<"createSplitBill">) => withVault(() => onDeviceDb.createSplitBill(p)),
  settlePeerDebt: (id: string, p?: Arg<"settlePeerDebt", 1>) =>
    withVault(() => onDeviceDb.settlePeerDebt(id, p)),
  deletePeerDebt: (id: string) => withVault(() => onDeviceDb.deletePeerDebt(id)),

  // Wallets & credit cards
  listWallets: () => withVault(() => onDeviceDb.listWallets()),
  getWalletsOverview: (month?: string) => withVault(() => onDeviceDb.getWalletsOverview(month)),
  createWallet: (p: Arg<"createWallet">) => withVault(() => onDeviceDb.createWallet(p)),
  updateWallet: (id: string, p: Arg<"updateWallet", 1>) =>
    withVault(() => onDeviceDb.updateWallet(id, p)),
  deleteWallet: (id: string) => withVault(() => onDeviceDb.deleteWallet(id)),
  createWalletTransfer: (p: Arg<"createWalletTransfer">) =>
    withVault(() => onDeviceDb.createWalletTransfer(p)),
  deleteWalletTransfer: (id: string) => withVault(() => onDeviceDb.deleteWalletTransfer(id)),

  // Reports & exports
  getReports: (months = 6) => withVault(() => onDeviceDb.getReports(months)),

  downloadCsv: async () => {
    const csv = await withVault(() => onDeviceDb.exportCsvString());
    await saveTextFile(
      csv,
      `balancio-ledger-${todayIsoDate()}.csv`,
      "text/csv;charset=utf-8",
      "Balancio ledger export",
    );
  },

  downloadFullBackupJson: async () => {
    const json = await withVault(() => onDeviceDb.exportFullBackupJson());
    await saveTextFile(
      json,
      `balancio-backup-${todayIsoDate()}.json`,
      "application/json;charset=utf-8",
      "Balancio backup",
    );
    recordBackupTimestamp();
  },

  downloadEncryptedBackupJson: async (passphrase: string) => {
    const json = await withVault(() => onDeviceDb.exportFullBackupJson());
    await saveTextFile(
      await encryptVaultPayload(json, passphrase),
      `balancio-quantum-vault-${todayIsoDate()}.json`,
      "application/json;charset=utf-8",
      "Balancio Quantum-Shield encrypted backup",
    );
    recordBackupTimestamp();
  },

  restoreFullBackupJson: async (rawJson: string, passphrase?: string) => {
    await hydrateVaultFromIndexedDb();
    const resolvedJson = isEncryptedVaultEnvelope(rawJson)
      ? await decryptVaultPayload(rawJson, passphrase || "")
      : rawJson;
    onDeviceDb.importFullBackupJson(resolvedJson);
    // Persist immediately: callers may reload the page right after restoring.
    flushVault();
    recordBackupTimestamp();
  },

  runSecuritySelfTest: () =>
    withVaultAndKeys(() => runQuantumCryptoSelfTest(onDeviceDb.exportFullBackupJson())),

  // AI accountant
  getAiStatus: () => withVaultAndKeys(() => getOnDeviceAiStatus()),
  listConversations: () => withVault(() => onDeviceDb.listConversations()),
  listMessages: (conversationId: string) =>
    withVault(() => onDeviceDb.listMessages(conversationId)),
  sendAiChat: (payload: Parameters<typeof sendOnDeviceAiChat>[0]) =>
    withVaultAndKeys(() => sendOnDeviceAiChat(payload)),
  confirmAiAction: (messageId: string, decision: "confirm" | "reject") =>
    withVault(() => onDeviceDb.resolvePendingMessage(messageId, decision)),
};
