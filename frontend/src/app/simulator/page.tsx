"use client";

import { AffordabilitySimulator } from "@/components/finance/affordability-simulator";
import { AppShell } from "@/components/layout/app-shell";

export default function SimulatorPage() {
  return (
    <AppShell>
      <AffordabilitySimulator />
    </AppShell>
  );
}
