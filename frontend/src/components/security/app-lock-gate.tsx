"use client";

import * as React from "react";
import { Delete, Fingerprint, Lock, ShieldCheck } from "lucide-react";
import { BrandLogo } from "@/components/ui/brand-logo";
import { syncNativeScreenShield } from "@/lib/app-updater";
import {
  getAppLockConfig,
  getRemainingLockoutSeconds,
  verifyAppLockPin,
  verifyBiometricUnlock,
  type AppLockConfig,
} from "@/lib/security/quantum-vault";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function AppLockGate() {
  const [config, setConfig] = React.useState<AppLockConfig | null>(null);
  const [locked, setLocked] = React.useState(false);
  const [privacyVeil, setPrivacyVeil] = React.useState(false);
  const [pinInput, setPinInput] = React.useState("");
  const [verifying, setVerifying] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = React.useState(0);
  const hiddenAtRef = React.useRef<number | null>(null);

  // Load initial App Lock config on mount
  React.useEffect(() => {
    const cfg = getAppLockConfig();
    setConfig(cfg);
    void syncNativeScreenShield(Boolean(cfg?.privacy_blur_enabled));
    if (cfg?.enabled) {
      setLocked(true);
      setCooldownSec(getRemainingLockoutSeconds());
    }

    const syncConfig = () => {
      const next = getAppLockConfig();
      setConfig(next);
      void syncNativeScreenShield(Boolean(next?.privacy_blur_enabled));
      if (!next?.enabled) {
        setLocked(false);
        setPinInput("");
        setErrorMsg(null);
      }
    };

    const onManualLock = () => {
      const latest = getAppLockConfig();
      if (latest?.enabled) {
        setPinInput("");
        setErrorMsg(null);
        setLocked(true);
      }
    };

    window.addEventListener("balancio:security-updated", syncConfig);
    window.addEventListener("balancio:lock-now", onManualLock);
    return () => {
      window.removeEventListener("balancio:security-updated", syncConfig);
      window.removeEventListener("balancio:lock-now", onManualLock);
    };
  }, []);

  // Countdown timer when brute-force lockout is active
  React.useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setInterval(() => {
      const rem = getRemainingLockoutSeconds();
      setCooldownSec(rem);
      if (rem <= 0) setErrorMsg(null);
    }, 1000);
    return () => clearInterval(t);
  }, [cooldownSec]);

  // Background auto-lock + privacy blur curtain on visibility change
  React.useEffect(() => {
    const onVisibility = () => {
      const latest = getAppLockConfig();
      if (document.visibilityState === "hidden") {
        hiddenAtRef.current = Date.now();
        if (latest?.privacy_blur_enabled ?? false) {
          setPrivacyVeil(true);
        }
        if (latest?.enabled && latest.auto_lock_minutes === 0) {
          setLocked(true);
          setPinInput("");
        }
      } else {
        setPrivacyVeil(false);
        if (latest?.enabled && hiddenAtRef.current !== null) {
          const elapsedMs = Date.now() - hiddenAtRef.current;
          const thresholdMs = Math.max(0, latest.auto_lock_minutes) * 60_000;
          if (elapsedMs >= thresholdMs) {
            setLocked(true);
            setPinInput("");
          }
        }
        hiddenAtRef.current = null;
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const attemptUnlock = React.useCallback(async (candidatePin: string) => {
    if (!candidatePin || candidatePin.length < 4) return;
    setVerifying(true);
    setErrorMsg(null);
    try {
      const res = await verifyAppLockPin(candidatePin);
      if (res.valid) {
        setLocked(false);
        setPinInput("");
        setErrorMsg(null);
      } else if (res.lockoutSeconds > 0) {
        setCooldownSec(res.lockoutSeconds);
        setPinInput("");
        setErrorMsg(`Too many failed attempts. Wait ${res.lockoutSeconds}s.`);
      } else {
        setPinInput("");
        setErrorMsg(
          `Incorrect PIN (${res.remainingTriesBeforeCooldown} attempt${res.remainingTriesBeforeCooldown === 1 ? "" : "s"} before cooldown).`,
        );
      }
    } finally {
      setVerifying(false);
    }
  }, []);

  const handleBiometric = React.useCallback(async () => {
    setErrorMsg(null);
    const ok = await verifyBiometricUnlock();
    if (ok) {
      setLocked(false);
      setPinInput("");
    } else {
      setErrorMsg("Biometric check cancelled — enter your PIN.");
    }
  }, []);

  // Physical keyboard support for desktop simulator & hardware keyboards
  React.useEffect(() => {
    if (!locked) return;
    const onKey = (e: KeyboardEvent) => {
      if (verifying || cooldownSec > 0) return;
      if (/^\d$/.test(e.key)) {
        setPinInput((prev) => (prev.length < 8 ? prev + e.key : prev));
      } else if (e.key === "Backspace") {
        setPinInput((prev) => prev.slice(0, -1));
      } else if (e.key === "Enter" && pinInput.length >= 4) {
        void attemptUnlock(pinInput);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [locked, verifying, cooldownSec, pinInput, attemptUnlock]);

  // Privacy veil when backgrounded (even if not yet locked)
  if (privacyVeil && !locked) {
    return (
      <div className="absolute inset-0 z-[60] flex flex-col items-center justify-center bg-background/95 backdrop-blur-xl">
        <BrandLogo size="md" />
        <p className="mt-3 text-xs font-semibold text-foreground">
          Balancio Privacy Shield Active
        </p>
      </div>
    );
  }

  if (!locked || !config?.enabled) return null;

  function appendDigit(d: string) {
    if (verifying || cooldownSec > 0) return;
    setErrorMsg(null);
    setPinInput((prev) => (prev.length < 8 ? prev + d : prev));
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Unlock Balancio Quantum Vault"
      className="absolute inset-0 z-[60] flex flex-col items-center justify-between bg-background px-6 pb-8 pt-10 text-foreground"
    >
      {/* Top Branding & Quantum-Shield Status */}
      <div className="flex flex-col items-center text-center">
        <BrandLogo size="md" className="shadow-md" />
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/70 px-3 py-1 text-[10px] font-semibold text-foreground">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Quantum-Shield AES-256 + SHA-512</span>
        </div>
        <h2 className="mt-3 text-base font-bold tracking-tight">
          Vault Locked
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Enter your PIN{config.biometric_enabled ? " or use Biometrics" : ""} to unlock
        </p>

        {/* PIN Dots */}
        <div className="mt-5 flex items-center justify-center gap-2.5">
          {Array.from({ length: Math.max(4, pinInput.length) }, (_, idx) => {
            const filled = idx < pinInput.length;
            return (
              <span
                key={idx}
                className={`h-3 w-3 rounded-full transition-all ${
                  filled
                    ? "scale-110 bg-[#0E3B2E] dark:bg-white"
                    : "border border-foreground/35 bg-transparent"
                }`}
              />
            );
          })}
        </div>

        {errorMsg && (
          <p className="mt-3 text-[11px] font-medium text-destructive">
            {errorMsg}
          </p>
        )}
        {cooldownSec > 0 && !errorMsg && (
          <p className="mt-3 text-[11px] font-medium text-destructive">
            Cooldown active: wait {cooldownSec}s
          </p>
        )}
      </div>

      {/* Tactile 3x4 Mobile Keypad */}
      <div className="w-full max-w-[276px] space-y-3">
        <div className="grid grid-cols-3 gap-2.5">
          {DIGITS.map((d) => (
            <button
              key={d}
              type="button"
              disabled={verifying || cooldownSec > 0}
              onClick={() => appendDigit(d)}
              className="flex h-12 items-center justify-center rounded-2xl border border-border bg-card font-mono text-base font-semibold text-foreground shadow-sm transition-transform active:scale-95 disabled:opacity-40"
            >
              {d}
            </button>
          ))}

          {config.biometric_enabled ? (
            <button
              type="button"
              onClick={() => void handleBiometric()}
              aria-label="Unlock with biometrics"
              className="flex h-12 items-center justify-center rounded-2xl border border-border bg-secondary text-foreground transition-transform active:scale-95"
            >
              <Fingerprint className="h-5 w-5" />
            </button>
          ) : (
            <div className="flex h-12 items-center justify-center text-muted-foreground/40">
              <Lock className="h-4 w-4" />
            </div>
          )}

          <button
            type="button"
            disabled={verifying || cooldownSec > 0}
            onClick={() => appendDigit("0")}
            className="flex h-13 items-center justify-center rounded-2xl border border-border bg-card font-mono text-base font-semibold text-foreground shadow-sm transition-transform active:scale-95 disabled:opacity-40"
          >
            0
          </button>

          <button
            type="button"
            disabled={verifying || pinInput.length === 0}
            onClick={() => setPinInput((p) => p.slice(0, -1))}
            aria-label="Delete digit"
            className="flex h-12 items-center justify-center rounded-2xl border border-border bg-secondary text-foreground transition-transform active:scale-95 disabled:opacity-40"
          >
            <Delete className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          disabled={verifying || cooldownSec > 0 || pinInput.length < 4}
          onClick={() => void attemptUnlock(pinInput)}
          className="flex h-11 w-full items-center justify-center rounded-2xl bg-[#0E3B2E] text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-90 disabled:opacity-40 dark:bg-white dark:text-black"
        >
          {verifying ? "Verifying SHA-512 Key..." : "Unlock Vault"}
        </button>
      </div>
    </div>
  );
}
