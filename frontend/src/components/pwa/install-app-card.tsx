"use client";

import * as React from "react";
import {
  CheckCircle2,
  Download,
  KeyRound,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useFinance } from "@/components/finance/finance-provider";
import { Badge } from "@/components/ui/badge";
import { BrandLogo } from "@/components/ui/brand-logo";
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
  getStoredGeminiKeysRaw,
  hydrateGeminiKeysFromDeviceVault,
  parseConfiguredGeminiKeys,
  setStoredGeminiKeysRaw,
} from "@/lib/on-device/gemini-ai";
import { isEncryptedVaultEnvelope } from "@/lib/security/quantum-vault";

export function InstallAppCard({
  onKeysUpdated,
}: {
  onKeysUpdated?: () => void;
}) {
  const { notifyDataMutated } = useFinance();
  const [keysInput, setKeysInput] = React.useState("");
  const [keyCount, setKeyCount] = React.useState(0);
  const [notice, setNotice] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    void hydrateGeminiKeysFromDeviceVault().then(() => {
      setKeysInput(getStoredGeminiKeysRaw());
      setKeyCount(parseConfiguredGeminiKeys().length);
    });
  }, []);

  function handleSaveKeys(e: React.FormEvent) {
    e.preventDefault();
    setStoredGeminiKeysRaw(keysInput);
    const count = parseConfiguredGeminiKeys().length;
    setKeyCount(count);
    setNotice(
      count > 0
        ? `Saved ${count} Gemini API key(s) privately on this device with automatic failover.`
        : "Cleared on-device Gemini keys. Offline financial engine remains active.",
    );
    notifyDataMutated();
    onKeysUpdated?.();
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (isEncryptedVaultEnvelope(text)) {
        setNotice(
          "Encrypted Quantum-Shield backup detected — enter its passphrase in Quantum-Shield Security above and tap Decrypt & Restore.",
        );
        return;
      }
      await api.restoreFullBackupJson(text);
      notifyDataMutated();
      setNotice("Phone backup restored successfully.");
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "Failed to restore backup file.",
      );
    } finally {
      e.target.value = "";
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2.5 text-sm">
            <BrandLogo size="xs" />
            <span>On-Phone Vault &amp; AI Keys</span>
          </CardTitle>
          <Badge variant="default" className="gap-1">
            <ShieldCheck className="h-3 w-3" />
            <span>Offline Ready</span>
          </Badge>
        </div>
        <CardDescription>
          100% private on-device storage. No website or server hosting required.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4 text-xs">
        <form onSubmit={handleSaveKeys} className="space-y-2">
          <label className="flex items-center justify-between text-xs font-medium text-foreground">
            <span className="flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5 text-highlight" />
              <span>Gemini Free API Keys (Comma-Separated)</span>
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {keyCount} active
            </span>
          </label>
          <Input
            type="password"
            value={keysInput}
            onChange={(e) => setKeysInput(e.target.value)}
            placeholder="AIzaSyKey1..., AIzaSyKey2..."
            className="font-mono text-xs"
          />
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Stored strictly inside your phone. Add multiple free Google AI Studio
            keys so if one hits quota, Balancio automatically switches to the next.
          </p>
          <Button type="submit" size="sm" variant="outline" className="w-full">
            Save On-Phone AI Keys
          </Button>
        </form>

        <div className="space-y-2 border-t border-border pt-3">
          <p className="font-medium text-foreground">
            Phone Ledger Backup &amp; Restore
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => void api.downloadFullBackupJson()}
            >
              <Download className="h-3.5 w-3.5" />
              Export Backup (.json)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              Restore Backup
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void handleRestoreFile(e)}
            />
          </div>
        </div>

        {notice && (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-background/60 p-2.5 text-[11px] text-foreground">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span>{notice}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
