"use client";

import { AIPanel } from "@/components/ai/ai-panel";
import { AppShell, useMobileShell } from "@/components/layout/app-shell";

function AiAccountantContent() {
  const { openDrawer } = useMobileShell();
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-border bg-card shadow-sm">
      <AIPanel onOpenMenu={openDrawer} />
    </div>
  );
}

export default function AiAccountantPage() {
  return (
    <AppShell>
      <AiAccountantContent />
    </AppShell>
  );
}
