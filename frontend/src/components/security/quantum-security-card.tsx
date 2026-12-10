"use client";

import * as React from "react";
import {
  Activity,
  CheckCircle2,
  Download,
  EyeOff,
  Fingerprint,
  Lock,
  ShieldCheck,
  Unlock,
  Upload,
} from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import {
  PQC_PBKDF2_ITERATIONS,
  disableAppLock,
  enrollBiometricUnlock,
  getAppLockConfig,
  isBiometricSupported,
  isEncryptedVaultEnvelope,
  setupAppLockPin,
  triggerManualAppLock,
  updateAppLockPreferences,
  type AppLockConfig,
  type CryptoSelfTestResult,
} from "@/lib/security/quantum-vault";

export function QuantumSecurityCard() {
  const { notifyDataMutated, showToast } = useFinance();

  const [lockCfg, setLockCfg] = React.useState<AppLockConfig | null>(null);
  const [bioAvailable, setBioAvailable] = React.useState(false);

  // PIN setup state
  const [newPin, setNewPin] = React.useState("");
  const [autoLockMins, setAutoLockMins] = React.useState("1");
  const [privacyBlur, setPrivacyBlur] = React.useState(true);
  const [savingPin, setSavingPin] = React.useState(false);

  // Encrypted backup export/restore state
  const [backupPassphrase, setBackupPassphrase] = React.useState("");
  const [encryptingBackup, setEncryptingBackup] = React.useState(false);
  const [restoringBackup, setRestoringBackup] = React.useState(false);
  const restoreInputRef = React.useRef<HTMLInputElement | null>(null);

  // Self-test state
  const [testingCrypto, setTestingCrypto] = React.useState(false);
  const [selfTest, setSelfTest] = React.useState<CryptoSelfTestResult | null>(
    null,
  );
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    const sync = () => {
      const cfg = getAppLockConfig();
      setLockCfg(cfg);
      if (cfg) {
        setAutoLockMins(String(cfg.auto_lock_minutes));
        setPrivacyBlur(cfg.privacy_blur_enabled);
      }
    };
    sync();
    void isBiometricSupported().then(setBioAvailable);
    window.addEventListener("balancio:security-updated", sync);
    return () => window.removeEventListener("balancio:security-updated", sync);
  }, []);

  async function handleEnableOrUpdatePin(e: React.FormEvent) {
    e.preventDefault();
    setSavingPin(true);
    setStatusMessage(null);
    try {
      const created = await setupAppLockPin({
        pin: newPin,
        autoLockMinutes: Number.parseInt(autoLockMins, 10) || 0,
        privacyBlurEnabled: privacyBlur,
      });
      setLockCfg(created);
      setNewPin("");
      setStatusMessage(
        "Quantum-Shield PIN active (PBKDF2-HMAC-SHA-512 • 210,000 rounds).",
      );
      showToast("Vault PIN Lock enabled.");
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Could not configure PIN.",
      );
    } finally {
      setSavingPin(false);
    }
  }

  function handleDisableLock() {
    disableAppLock();
    setLockCfg(null);
    setStatusMessage("App Lock disabled.");
    showToast("Vault PIN Lock turned off.");
  }

  async function handleEnrollBiometrics() {
    setStatusMessage(null);
    try {
      const ok = await enrollBiometricUnlock();
      if (ok) {
        setLockCfg(getAppLockConfig());
        setStatusMessage("Hardware Biometric Unlock enrolled.");
        showToast("Fingerprint / Face Unlock enabled.");
      }
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Biometric setup cancelled.",
      );
    }
  }

  async function handleExportEncryptedBackup() {
    if (backupPassphrase.trim().length < 4) {
      setStatusMessage(
        "Enter a backup passphrase (at least 4 characters) to seal your encrypted vault.",
      );
      return;
    }
    setEncryptingBackup(true);
    setStatusMessage(null);
    try {
      await api.downloadEncryptedBackupJson(backupPassphrase.trim());
      setStatusMessage(
        "Quantum-Encrypted Backup exported (AES-256-GCM + HMAC-SHA-512 tamper seal).",
      );
      showToast("Encrypted Quantum-Shield backup saved.");
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Encrypted backup failed.",
      );
    } finally {
      setEncryptingBackup(false);
    }
  }

  async function handleRestoreEncryptedOrPlainFile(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoringBackup(true);
    setStatusMessage(null);
    try {
      const rawText = await file.text();
      const encryptedEnv = isEncryptedVaultEnvelope(rawText);
      if (encryptedEnv && !backupPassphrase.trim()) {
        setStatusMessage(
          "This is a Quantum-Encrypted backup — enter its passphrase in the box above and tap Restore again.",
        );
        return;
      }
      await api.restoreFullBackupJson(rawText, backupPassphrase.trim());
      notifyDataMutated();
      setStatusMessage(
        encryptedEnv
          ? "HMAC-SHA-512 seal verified & AES-256-GCM vault restored."
          : "Ledger backup restored.",
      );
      showToast("Vault backup verified and restored.");
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Failed to decrypt or restore file.",
      );
    } finally {
      setRestoringBackup(false);
      e.target.value = "";
    }
  }

  async function handleRunSelfTest() {
    setTestingCrypto(true);
    setStatusMessage(null);
    try {
      const res = await api.runSecuritySelfTest();
      setSelfTest(res);
      showToast(
        res.passed
          ? `Quantum-Shield verified in ${res.durationMs}ms`
          : "Security check reported a warning",
      );
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Cryptographic self-test failed.",
      );
    } finally {
      setTestingCrypto(false);
    }
  }

  const isLockedEnabled = Boolean(lockCfg?.enabled);

  return (
    <Card id="quantum-security-card">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheck className="h-4 w-4 text-foreground" />
            <span>Quantum-Shield Security</span>
          </CardTitle>
          <Badge
            variant={isLockedEnabled ? "default" : "outline"}
            className="text-[10px]"
          >
            {isLockedEnabled ? "Vault Lock Active" : "CNSA 2.0 AES-256"}
          </Badge>
        </div>
        <CardDescription>
          Post-quantum-resilient AES-256-GCM encryption, SHA-512 tamper seals, non-extractable keys, and biometric App Lock.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4 text-xs">
        {/* 2x2 Cryptographic Architecture Posture Grid */}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-[12px] border border-border bg-secondary/35 p-2.5">
            <p className="text-[10px] text-muted-foreground">Quantum Margin</p>
            <p className="mt-0.5 font-mono text-xs font-semibold text-foreground">
              AES-256-GCM
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              128-bit Grover PQ
            </p>
          </div>

          <div className="rounded-[12px] border border-border bg-secondary/35 p-2.5">
            <p className="text-[10px] text-muted-foreground">Key Derivation</p>
            <p className="mt-0.5 font-mono text-xs font-semibold text-foreground">
              SHA-512 KDF
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              {(PQC_PBKDF2_ITERATIONS / 1000).toFixed(0)}k PBKDF2 + HKDF
            </p>
          </div>

          <div className="rounded-[12px] border border-border bg-secondary/35 p-2.5">
            <p className="text-[10px] text-muted-foreground">Tamper Seal</p>
            <p className="mt-0.5 font-mono text-xs font-semibold text-foreground">
              HMAC-SHA-512
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              Encrypt-then-MAC
            </p>
          </div>

          <div className="rounded-[12px] border border-border bg-secondary/35 p-2.5">
            <p className="text-[10px] text-muted-foreground">AI Key Storage</p>
            <p className="mt-0.5 font-mono text-xs font-semibold text-foreground">
              Non-Extractable
            </p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              Hardware / IDB Key
            </p>
          </div>
        </div>

        {/* Section 1: PIN + Biometric App Lock & Privacy Screen Blur */}
        <div className="space-y-2.5 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 font-semibold text-foreground">
              <Lock className="h-3.5 w-3.5" />
              <span>App Lock &amp; Privacy Blur</span>
            </p>
            {isLockedEnabled && (
              <button
                type="button"
                onClick={() => triggerManualAppLock()}
                className="rounded-full bg-[#0E3B2E] px-2.5 py-1 text-[10px] font-semibold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-black"
              >
                Lock Now
              </button>
            )}
          </div>

          <form onSubmit={(e) => void handleEnableOrUpdatePin(e)} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="block text-[10px] font-medium text-muted-foreground">
                  {isLockedEnabled ? "New PIN (4–8 digits)" : "Set PIN (4–8 digits)"}
                </label>
                <Input
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4,8}"
                  maxLength={8}
                  value={newPin}
                  onChange={(e) =>
                    setNewPin(e.target.value.replace(/[^\d]/g, ""))
                  }
                  placeholder="e.g. 2580"
                  className="font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-medium text-muted-foreground">
                  Auto-Lock Timer
                </label>
                <select
                  value={autoLockMins}
                  onChange={(e) => {
                    setAutoLockMins(e.target.value);
                    if (isLockedEnabled) {
                      updateAppLockPreferences({
                        auto_lock_minutes: Number.parseInt(e.target.value, 10) || 0,
                      });
                    }
                  }}
                  aria-label="Auto-lock timer"
                  className="flex h-10 w-full rounded-[12px] border border-input bg-background px-3 text-xs shadow-sm"
                >
                  <option value="0">Immediate</option>
                  <option value="1">After 1 min</option>
                  <option value="5">After 5 min</option>
                  <option value="15">After 15 min</option>
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between gap-2 rounded-[12px] border border-border bg-secondary/35 px-3 py-2 text-[11px]">
              <span className="flex items-center gap-1.5 text-foreground">
                <EyeOff className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span>Blur screen in background / app switcher</span>
              </span>
              <input
                type="checkbox"
                checked={privacyBlur}
                onChange={(e) => {
                  setPrivacyBlur(e.target.checked);
                  if (isLockedEnabled) {
                    updateAppLockPreferences({
                      privacy_blur_enabled: e.target.checked,
                    });
                  }
                }}
              />
            </label>

            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                size="sm"
                disabled={savingPin || newPin.length < 4}
                className="h-9 flex-1 rounded-[12px] text-xs"
              >
                {savingPin
                  ? "Deriving SHA-512..."
                  : isLockedEnabled
                    ? "Update PIN"
                    : "Enable PIN Lock"}
              </Button>

              {isLockedEnabled && bioAvailable && !lockCfg?.biometric_enabled && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5 rounded-[12px] text-xs"
                  onClick={() => void handleEnrollBiometrics()}
                >
                  <Fingerprint className="h-3.5 w-3.5" />
                  <span>Enable Biometrics</span>
                </Button>
              )}

              {isLockedEnabled && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1 rounded-[12px] text-xs"
                  onClick={handleDisableLock}
                >
                  <Unlock className="h-3.5 w-3.5" />
                  <span>Turn Off</span>
                </Button>
              )}
            </div>
          </form>
        </div>

        {/* Section 2: Quantum-Encrypted Vault Backup (AES-256-GCM + HMAC-SHA-512) */}
        <div className="space-y-2.5 border-t border-border pt-3">
          <p className="font-semibold text-foreground">
            Quantum-Encrypted Vault Backup
          </p>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Seals your entire ledger with 256-bit AES-GCM and HMAC-SHA-512 so cloud drives or quantum search cannot read it without your passphrase.
          </p>

          <Input
            type="password"
            value={backupPassphrase}
            onChange={(e) => setBackupPassphrase(e.target.value)}
            placeholder="Backup passphrase (4+ chars for encrypt / decrypt)"
            className="font-mono"
          />

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={encryptingBackup}
              className="h-9 gap-1.5 rounded-[12px] text-xs"
              onClick={() => void handleExportEncryptedBackup()}
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                {encryptingBackup ? "Encrypting..." : "Encrypted Export"}
              </span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={restoringBackup}
              className="h-9 gap-1.5 rounded-[12px] text-xs"
              onClick={() => restoreInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>
                {restoringBackup ? "Decrypting..." : "Decrypt & Restore"}
              </span>
            </Button>
            <input
              ref={restoreInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void handleRestoreEncryptedOrPlainFile(e)}
            />
          </div>
        </div>

        {/* Section 3: Live On-Phone Cryptographic Integrity Self-Test */}
        <div className="space-y-2 border-t border-border pt-3">
          <button
            type="button"
            disabled={testingCrypto}
            onClick={() => void handleRunSelfTest()}
            className="flex w-full items-center justify-center gap-1.5 rounded-[12px] border border-border bg-secondary/45 px-3 py-2 text-[11px] font-semibold text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
          >
            <Activity className="h-3.5 w-3.5 shrink-0" />
            <span>
              {testingCrypto
                ? "Running AES-256-GCM & SHA-512 Self-Test..."
                : "Run Live Quantum-Shield Crypto Audit"}
            </span>
          </button>

          {selfTest && (
            <div className="space-y-1 rounded-[12px] border border-border bg-secondary/35 p-2.5 text-[11px]">
              <div className="flex items-center justify-between font-semibold text-foreground">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D] dark:text-white" />
                  <span>
                    {selfTest.passed ? "All Crypto Checks Passed" : "Check Warning"}
                  </span>
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {selfTest.durationMs} ms
                </span>
              </div>
              <p className="text-[10px] text-muted-foreground">
                Tamper-flip rejected: <strong>{selfTest.tamperRejected ? "Yes" : "No"}</strong>{" "}
                &bull; Non-extractable key:{" "}
                <strong>{selfTest.nonExtractableKeyReady ? "Locked" : "Fallback"}</strong>
              </p>
              <p className="truncate font-mono text-[10px] text-muted-foreground">
                SHA-512 Vault Seal: {selfTest.ledgerDigestHex}...
              </p>
            </div>
          )}
        </div>

        {statusMessage && (
          <div className="flex items-center gap-2 rounded-[12px] border border-border bg-secondary/50 p-2.5 text-[11px] text-foreground">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span>{statusMessage}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
