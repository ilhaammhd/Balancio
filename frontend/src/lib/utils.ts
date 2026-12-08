import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Constructing Intl.NumberFormat is expensive and formatCurrency runs dozens of
// times per render, so cache one formatter per currency code.
const currencyFormatters = new Map<string, Intl.NumberFormat | null>();

function getCurrencyFormatter(currencyCode: string): Intl.NumberFormat | null {
  if (currencyFormatters.has(currencyCode)) {
    return currencyFormatters.get(currencyCode) ?? null;
  }
  let formatter: Intl.NumberFormat | null = null;
  try {
    formatter = new Intl.NumberFormat(
      currencyCode === "INR" ? "en-IN" : "en-US",
      {
        style: "currency",
        currency: currencyCode,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      },
    );
  } catch {
    formatter = null; // invalid currency code → plain-text fallback
  }
  currencyFormatters.set(currencyCode, formatter);
  return formatter;
}

export function formatCurrency(
  amount: number | string | null | undefined,
  currencyCode = "INR",
): string {
  const numeric =
    typeof amount === "string" ? Number.parseFloat(amount) : (amount ?? 0);
  const safeValue = Number.isFinite(numeric) ? numeric : 0;
  const formatter = getCurrencyFormatter(currencyCode);
  return formatter
    ? formatter.format(safeValue)
    : `${currencyCode} ${safeValue.toFixed(2)}`;
}

/**
 * Today's date as YYYY-MM-DD in the device's LOCAL timezone.
 * (`new Date().toISOString()` is UTC, which is "yesterday" before 05:30 in IST.)
 */
export function localIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
