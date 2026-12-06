"use client";

import { AIPanel } from "@/components/ai/ai-panel";
import { AppShell } from "@/components/layout/app-shell";
import { Card } from "@/components/ui/card";

export default function AiAccountantPage() {
  return (
    <AppShell>
      <Card className="h-[calc(100vh-8rem)] overflow-hidden">
        <AIPanel />
      </Card>
    </AppShell>
  );
}
