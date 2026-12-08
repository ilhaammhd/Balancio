import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

function isRealSupabaseValue(val: string | undefined): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return (
    !lower.includes("your-project-ref") &&
    !lower.startsWith("your-") &&
    !lower.startsWith("<your")
  );
}

export function isSupabasePublicConfigured(): boolean {
  return (
    isRealSupabaseValue(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    isRealSupabaseValue(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  );
}

export function createBrowserSupabaseClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!isRealSupabaseValue(url) || !isRealSupabaseValue(anonKey)) {
    return null;
  }
  return createBrowserClient(url!.trim(), anonKey!.trim());
}

