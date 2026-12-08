"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export default function AuthCallbackPage() {
  const router = useRouter();

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const next = params.get("next") || "/";
    const safeNext = next.startsWith("/") ? next : "/";

    async function complete() {
      if (code) {
        const sb = createBrowserSupabaseClient();
        if (sb) {
          await sb.auth.exchangeCodeForSession(code).catch(() => undefined);
        }
      }
      router.replace(safeNext);
    }
    void complete();
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-xs text-muted-foreground">
      Completing sign-in...
    </div>
  );
}
